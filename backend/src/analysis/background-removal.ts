/**
 * Suppression automatique de l'arrière-plan par IA, comme remove.bg.
 *
 * Ordre (BG_PROVIDER = auto, défaut) : Canva Background Remover (canva.ts, si un jeton Canva est configuré),
 * puis rembg, puis détourage local sans IA. BG_PROVIDER = canva | rembg | local force un seul moteur.
 *
 * rembg
 * (https://github.com/danielgatis/rembg, licence MIT) lancé en serveur HTTP (`rembg s`).
 *
 * Le service rembg tourne à part (dossier `rembg/`, déployable sur Render) ; son adresse est
 * donnée par REMBG_URL. Sans REMBG_URL, ou si le service ne répond pas, l'application garde
 * le détourage local sans IA (segmentation.ts).
 */
import { Logger } from '@nestjs/common';
import sharp from 'sharp';
import { canvaConfigured, canvaRemoveBackground } from './canva';

const log = new Logger('BackgroundRemoval');

export const rembgUrl = () => process.env.REMBG_URL?.replace(/\/+$/, '') || null;
/** Modèle rembg : isnet-general-use (qualité), u2netp (léger, offre Render gratuite), birefnet-general… */
const rembgModel = () => process.env.REMBG_MODEL || 'isnet-general-use';
const timeoutMs = () => Number(process.env.REMBG_TIMEOUT_MS ?? 60_000);
/**
 * Côté le plus long envoyé à rembg : ses modèles travaillent en 1024 px (isnet, birefnet) ou 320 px (u2net),
 * une photo plus grande n'apporte rien au masque mais allonge l'envoi, le décodage et l'inférence.
 * Le masque est ensuite agrandi à la taille de la photo.
 */
const rembgEdge = () => Number(process.env.REMBG_MAX_EDGE ?? 1024);

export type BackgroundSource = 'canva' | 'rembg';

const provider = () => (process.env.BG_PROVIDER || 'auto').toLowerCase();

/** Photo réduite (côté le plus long ≤ edge) en JPEG pour l'envoi aux services de détourage. */
const toJpeg = (rgb: Uint8Array, width: number, height: number, edge: number) =>
  sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), { raw: { width, height, channels: 3 } })
    .resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();

/** Masque (1 canal) agrandi à la taille de la photo ; null s'il est vide (rien détecté). */
async function maskFrom(img: sharp.Sharp, width: number, height: number): Promise<Uint8Array | null> {
  const mask = await img.resize(width, height, { fit: 'fill', kernel: 'linear' }).raw().toBuffer();
  if (mask.length !== width * height) throw new Error('masque de taille inattendue');
  const alpha = new Uint8Array(mask.buffer, mask.byteOffset, mask.length);
  let fg = 0;
  for (let i = 0; i < alpha.length; i += 16) if (alpha[i] >= 128) fg++;
  return fg === 0 ? null : alpha;
}

/** Canva Background Remover : canal alpha du PNG transparent renvoyé. */
async function viaCanva(rgb: Uint8Array, width: number, height: number): Promise<Uint8Array | null> {
  const jpeg = await toJpeg(rgb, width, height, Number(process.env.CANVA_MAX_EDGE ?? 2048));
  const png = await canvaRemoveBackground(jpeg, 'cle-analyse');
  return maskFrom(sharp(png).ensureAlpha().extractChannel('alpha'), width, height);
}

/** rembg : masque seul (PNG en niveaux de gris). */
async function viaRembg(base: string, rgb: Uint8Array, width: number, height: number): Promise<Uint8Array | null> {
  const jpeg = await toJpeg(rgb, width, height, rembgEdge());
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('model', rembgModel());
  form.append('om', 'true');
  const res = await fetch(`${base}/api/remove`, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs()) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const png = Buffer.from(await res.arrayBuffer());
  return maskFrom(sharp(png).toColourspace('b-w').extractChannel(0), width, height);
}

/**
 * Masque alpha (0 = fond, 255 = objet), aux dimensions de la photo, et moteur qui l'a produit.
 * Renvoie null si aucun moteur n'est configuré ou si tous ont échoué (détourage local).
 */
export async function removeBackground(
  rgb: Uint8Array,
  width: number,
  height: number,
): Promise<{ alpha: Uint8Array; source: BackgroundSource } | null> {
  const mode = provider();
  if (mode === 'local') return null;
  if ((mode === 'auto' || mode === 'canva') && canvaConfigured()) {
    try {
      const alpha = await viaCanva(rgb, width, height);
      if (alpha) return { alpha, source: 'canva' };
    } catch (e) {
      log.warn(`Canva Background Remover indisponible : ${(e as Error).message}`);
    }
  }
  const base = rembgUrl();
  if ((mode === 'auto' || mode === 'rembg') && base) {
    try {
      const alpha = await viaRembg(base, rgb, width, height);
      if (alpha) return { alpha, source: 'rembg' };
    } catch (e) {
      log.warn(`rembg indisponible, détourage local utilisé : ${(e as Error).message}`);
    }
  }
  return null;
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
