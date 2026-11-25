/**
 * Suppression de l'arrière-plan par le modèle remove.bg, via l'API Leonardo.Ai (même modèle que remove.bg,
 * dont l'API ferme le 1er décembre 2026). Clé : LEONARDO_API_KEY. Aucun filtre local : sans réponse,
 * la clé n'est pas détourée et l'erreur est affichée.
 *
 * POST https://cloud.leonardo.ai/api/rest/v2/generationssync, model « remove-bg », photo en base64,
 * sortie PNG RGBA : le canal alpha devient le masque de la clé.
 * Vitesse : photo envoyée réduite (REMOVEBG_MAX_EDGE, 1 500 px) en JPEG 88, en arrière-plan de l'envoi.
 */
import sharp from 'sharp';

const API = 'https://cloud.leonardo.ai/api/rest/v2/generationssync';
const apiKey = () => process.env.LEONARDO_API_KEY || null;
const maxEdge = () => Number(process.env.REMOVEBG_MAX_EDGE ?? 1500);
const timeoutMs = () => Number(process.env.REMOVEBG_TIMEOUT_MS ?? 60_000);

type Fetch = typeof fetch;

/** PNG transparent produit par remove-bg (Leonardo) pour une image JPEG/PNG. */
export async function leonardoRemoveBg(image: Buffer, key: string, f: Fetch = fetch): Promise<Buffer> {
  const deadline = Date.now() + timeoutMs();
  const res = await f(API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      model: 'remove-bg',
      ephemeral: true,
      public: false,
      parameters: {
        size: 'auto',
        format: 'png',
        channels: 'rgba',
        guidances: { image_reference: [{ image: { type: 'BASE64', data: image.toString('base64') } }] },
      },
    }),
    signal: AbortSignal.timeout(timeoutMs()),
  });
  const body = (await res.json().catch(() => ({}))) as { results?: Array<{ url?: string }>; error?: string; message?: string };
  if (!res.ok) throw new Error(`remove.bg (Leonardo) : HTTP ${res.status}${body.error || body.message ? ` — ${body.error ?? body.message}` : ''}`);
  const url = body.results?.[0]?.url;
  if (!url) throw new Error('remove.bg (Leonardo) : réponse sans image');
  const png = await f(url, { signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now())) });
  if (!png.ok) throw new Error(`remove.bg (Leonardo) : téléchargement HTTP ${png.status}`);
  return Buffer.from(await png.arrayBuffer());
}

/** Masque alpha (0 = fond, 255 = clé) aux dimensions de la photo. Lève une erreur sinon. */
export async function removeBackground(rgb: Uint8Array, width: number, height: number, f: Fetch = fetch): Promise<Uint8Array> {
  const key = apiKey();
  if (!key) throw new Error('Détourage non configuré : renseignez LEONARDO_API_KEY (clé API Leonardo.Ai, modèle remove.bg).');
  const jpeg = await sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), { raw: { width, height, channels: 3 } })
    .resize(maxEdge(), maxEdge(), { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
  const png = await leonardoRemoveBg(jpeg, key, f);
  const mask = await sharp(png).ensureAlpha().extractChannel('alpha').resize(width, height, { fit: 'fill', kernel: 'linear' }).raw().toBuffer();
  if (mask.length !== width * height) throw new Error('masque remove.bg de taille inattendue');
  const alpha = new Uint8Array(mask.buffer, mask.byteOffset, mask.length);
  let fg = 0;
  for (let i = 0; i < alpha.length; i += 16) if (alpha[i] >= 128) fg++;
  if (fg === 0) throw new Error('remove.bg n’a trouvé aucune clé sur la photo.');
  return alpha;
}

/** Rotation de 90° d'un masque d'un canal (même convention que ImageStoreService.rotate). */
export function rotateMask(src: Uint8Array, w: number, h: number, clockwise: boolean): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [nx, ny] = clockwise ? [h - 1 - y, x] : [y, w - 1 - x];
      out[ny * h + nx] = src[y * w + x];
    }
  }
  return out;
}
