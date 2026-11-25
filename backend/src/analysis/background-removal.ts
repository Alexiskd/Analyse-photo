/**
 * Suppression de l'arrière-plan par rembg (https://github.com/danielgatis/rembg, licence MIT, comme remove.bg),
 * lancé en serveur HTTP (`rembg s`, dossier `rembg/`, déployable sur Render). Adresse : REMBG_URL.
 * Aucun filtre local : sans rembg, la clé n'est pas détourée et l'erreur est affichée.
 *
 * Vitesse : la photo est envoyée réduite (REMBG_MAX_EDGE, 1 024 px : taille de travail des modèles rembg) en JPEG 85 ;
 * l'envoi se fait en arrière-plan, la photo s'affiche tout de suite (ImageStoreService.add).
 */
import sharp from 'sharp';

export const rembgUrl = () => process.env.REMBG_URL?.replace(/\/+$/, '') || null;
/** Modèle rembg : u2netp (léger, offre Render gratuite 512 Mo), isnet-general-use (qualité, ~1 Go). */
const rembgModel = () => process.env.REMBG_MODEL || 'u2netp';
const timeoutMs = () => Number(process.env.REMBG_TIMEOUT_MS ?? 90_000);
const rembgEdge = () => Number(process.env.REMBG_MAX_EDGE ?? 1024);

/** Masque alpha (0 = fond, 255 = clé) aux dimensions de la photo, calculé par rembg. Lève une erreur sinon. */
export async function removeBackground(rgb: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const base = rembgUrl();
  if (!base) throw new Error('rembg non configuré : renseignez REMBG_URL (adresse du service rembg).');
  const jpeg = await sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), { raw: { width, height, channels: 3 } })
    .resize(rembgEdge(), rembgEdge(), { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('model', rembgModel());
  form.append('om', 'true'); // masque seul : PNG en niveaux de gris
  const res = await fetch(`${base}/api/remove`, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs()) });
  if (!res.ok) throw new Error(`rembg : HTTP ${res.status}`);
  const png = Buffer.from(await res.arrayBuffer());
  const mask = await sharp(png).toColourspace('b-w').extractChannel(0).resize(width, height, { fit: 'fill', kernel: 'linear' }).raw().toBuffer();
  if (mask.length !== width * height) throw new Error('masque rembg de taille inattendue');
  const alpha = new Uint8Array(mask.buffer, mask.byteOffset, mask.length);
  let fg = 0;
  for (let i = 0; i < alpha.length; i += 16) if (alpha[i] >= 128) fg++;
  if (fg === 0) throw new Error('rembg n’a trouvé aucune clé sur la photo.');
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
