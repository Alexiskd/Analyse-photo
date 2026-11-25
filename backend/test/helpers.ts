/**
 * Aides de test : masque « type Canva » d'une photo synthétique (clé plus sombre que le fond clair)
 * et faux serveur Canva Connect (import, background_removal, PNG transparent).
 */
import { rgbToGray } from '../src/analysis/vision';

/** Masque alpha (0 / 255) : pixels nettement plus sombres que le fond clair des photos de test. */
export function maskOf(rgb: Uint8Array, w: number, h: number, threshold = 140): Uint8Array {
  const g = rgbToGray(rgb, w, h).data;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = g[i] < threshold ? 255 : 0;
  return a;
}

/** Remplace fetch par un faux Canva : le PNG renvoyé a pour alpha maskOf() de la photo importée. */
export async function fakeCanvaFetch(threshold = 140): Promise<() => void> {
  const sharp = (await import('sharp')).default;
  const original = globalThis.fetch;
  const uploads = new Map<string, Buffer>();
  let n = 0;
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url.endsWith('/asset-uploads')) {
      const id = `A${++n}`;
      uploads.set(id, Buffer.from(init.body as Uint8Array));
      return json({ job: { id: `up-${id}`, status: 'success', asset: { id } } });
    }
    if (url.endsWith('/image-transformations')) {
      const { asset_id } = JSON.parse(String(init.body));
      return json({ job: { status: 'success', result: { asset: { id: `${asset_id}-bg` }, url: `https://cdn.canva.test/${asset_id}.png` } } });
    }
    const m = /cdn\.canva\.test\/(A\d+)\.png$/.exec(url);
    if (m) {
      const { data, info } = await sharp(uploads.get(m[1])!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const rgb = new Uint8Array(data.buffer, data.byteOffset, data.length);
      const alpha = maskOf(rgb, info.width, info.height, threshold);
      const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
        .joinChannel(Buffer.from(alpha), { raw: { width: info.width, height: info.height, channels: 1 } })
        .png()
        .toBuffer();
      return new Response(new Uint8Array(png));
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  process.env.CANVA_ACCESS_TOKEN = 'test';
  return () => {
    globalThis.fetch = original;
    delete process.env.CANVA_ACCESS_TOKEN;
  };
}
