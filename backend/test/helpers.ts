/**
 * Aides de test : masque « type rembg » d'une photo synthétique (clé plus sombre que le fond clair)
 * et faux serveur rembg (POST /api/remove → masque PNG en niveaux de gris).
 */
import { rgbToGray } from '../src/analysis/vision';

/** Masque alpha (0 / 255) : pixels nettement plus sombres que le fond clair des photos de test. */
export function maskOf(rgb: Uint8Array, w: number, h: number, threshold = 140): Uint8Array {
  const g = rgbToGray(rgb, w, h).data;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = g[i] < threshold ? 255 : 0;
  return a;
}

/** Remplace fetch par un faux rembg : le masque renvoyé est maskOf() de la photo reçue. */
export async function fakeRembgFetch(threshold = 140): Promise<() => void> {
  const sharp = (await import('sharp')).default;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    if (!String(input).endsWith('/api/remove')) return new Response('', { status: 404 });
    const file = (init.body as FormData).get('file') as Blob;
    const { data, info } = await sharp(Buffer.from(await file.arrayBuffer())).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const mask = maskOf(new Uint8Array(data.buffer, data.byteOffset, data.length), info.width, info.height, threshold);
    const png = await sharp(Buffer.from(mask), { raw: { width: info.width, height: info.height, channels: 1 } }).png().toBuffer();
    return new Response(new Uint8Array(png));
  }) as typeof fetch;
  process.env.REMBG_URL = 'http://rembg.test';
  return () => {
    globalThis.fetch = original;
    delete process.env.REMBG_URL;
  };
}
