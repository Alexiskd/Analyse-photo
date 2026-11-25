/**
 * Aides de test : masque « type remove.bg » d'une photo synthétique (clé plus sombre que le fond clair)
 * et faux serveur Leonardo.Ai (model remove-bg, sync : PNG RGBA).
 */
import { rgbToGray } from '../src/analysis/vision';

/** Masque alpha (0 / 255) : pixels nettement plus sombres que le fond clair des photos de test. */
export function maskOf(rgb: Uint8Array, w: number, h: number, threshold = 140): Uint8Array {
  const g = rgbToGray(rgb, w, h).data;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = g[i] < threshold ? 255 : 0;
  return a;
}

/** Faux fetch Leonardo : generationssync renvoie une URL, l'URL renvoie le PNG RGBA (alpha = maskOf de la photo). */
export async function fakeRemoveBgFetchFn(threshold = 140): Promise<{ f: typeof fetch; calls: Array<{ url: string; init: RequestInit }> }> {
  const sharp = (await import('sharp')).default;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const outputs = new Map<string, Buffer>();
  const f = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === 'https://cloud.leonardo.ai/api/rest/v2/generationssync') {
      const body = JSON.parse(String(init.body));
      const jpeg = Buffer.from(body.parameters.guidances.image_reference[0].image.data, 'base64');
      const { data, info } = await sharp(jpeg).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const alpha = maskOf(new Uint8Array(data.buffer, data.byteOffset, data.length), info.width, info.height, threshold);
      const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
        .joinChannel(Buffer.from(alpha), { raw: { width: info.width, height: info.height, channels: 1 } })
        .png()
        .toBuffer();
      const out = `https://cdn.leonardo.test/${outputs.size}.png`;
      outputs.set(out, png);
      return new Response(JSON.stringify({ id: 'g1', cost: { amount: '0.1047', unit: 'DOLLARS' }, results: [{ url: out, contentType: 'image/png' }] }), { status: 200 });
    }
    const png = outputs.get(url);
    return png ? new Response(new Uint8Array(png)) : new Response('', { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

/** Remplace le fetch global par le faux Leonardo (et fournit une clé de test). */
export async function fakeRemoveBgFetch(threshold = 140): Promise<() => void> {
  const original = globalThis.fetch;
  globalThis.fetch = (await fakeRemoveBgFetchFn(threshold)).f;
  process.env.LEONARDO_API_KEY = 'test';
  return () => {
    globalThis.fetch = original;
    delete process.env.LEONARDO_API_KEY;
  };
}
