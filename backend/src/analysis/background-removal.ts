/**
 * Suppression automatique de l'arrière-plan par IA, comme remove.bg, avec rembg
 * (https://github.com/danielgatis/rembg, licence MIT) lancé en serveur HTTP (`rembg s`).
 *
 * Le service rembg tourne à part (dossier `rembg/`, déployable sur Render) ; son adresse est
 * donnée par REMBG_URL. Sans REMBG_URL, ou si le service ne répond pas, l'application garde
 * le détourage local sans IA (segmentation.ts).
 */
import { Logger } from '@nestjs/common';
import sharp from 'sharp';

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

/**
 * Masque alpha (0 = fond, 255 = objet), aux dimensions de la photo, calculé par rembg.
 * Renvoie null si rembg n'est pas configuré ou a échoué.
 */
export async function removeBackground(rgb: Uint8Array, width: number, height: number): Promise<Uint8Array | null> {
  const base = rembgUrl();
  if (!base) return null;
  try {
    const jpeg = await sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), { raw: { width, height, channels: 3 } })
      .resize(rembgEdge(), rembgEdge(), { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }), 'photo.jpg');
    form.append('model', rembgModel());
    form.append('om', 'true'); // masque seul : PNG en niveaux de gris
    const res = await fetch(`${base}/api/remove`, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs()) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const png = Buffer.from(await res.arrayBuffer());
    const mask = await sharp(png)
      .resize(width, height, { fit: 'fill', kernel: 'linear' })
      .toColourspace('b-w')
      .extractChannel(0)
      .raw()
      .toBuffer();
    if (mask.length !== width * height) throw new Error('masque de taille inattendue');
    const alpha = new Uint8Array(mask.buffer, mask.byteOffset, mask.length);
    // Masque vide (rien détecté) : inutile, on garde le détourage local.
    let fg = 0;
    for (let i = 0; i < alpha.length; i += 16) if (alpha[i] >= 128) fg++;
    if (fg === 0) return null;
    return alpha;
  } catch (e) {
    log.warn(`rembg indisponible, détourage local utilisé : ${(e as Error).message}`);
    return null;
  }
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
