/**
 * Suppression de l'arrière-plan : uniquement le Canva Background Remover (API Canva Connect, canva.ts).
 * Aucun filtre local, aucun autre moteur : sans Canva, la clé n'est pas détourée et l'erreur est affichée.
 *
 * Vitesse : la photo est envoyée réduite (CANVA_MAX_EDGE, 1200 px par défaut = taille de travail du
 * détourage : plus grand n'apporte rien au masque) en JPEG 85 ; l'envoi se fait en arrière-plan,
 * la photo s'affiche tout de suite (ImageStoreService.add).
 */
import sharp from 'sharp';
import { CanvaError, canvaConfigured, canvaRemoveBackground } from './canva';

const canvaEdge = () => Number(process.env.CANVA_MAX_EDGE ?? 1200);

/** Masque alpha (0 = fond, 255 = clé) aux dimensions de la photo, calculé par Canva. Lève une erreur sinon. */
export async function removeBackground(rgb: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  if (!canvaConfigured()) throw new CanvaError('Canva non connecté : renseignez CANVA_CLIENT_ID, CANVA_CLIENT_SECRET et CANVA_REFRESH_TOKEN (voir /api/canva/connect).');
  const jpeg = await sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), { raw: { width, height, channels: 3 } })
    .resize(canvaEdge(), canvaEdge(), { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  const png = await canvaRemoveBackground(jpeg, 'cle-analyse');
  const mask = await sharp(png).ensureAlpha().extractChannel('alpha').resize(width, height, { fit: 'fill', kernel: 'linear' }).raw().toBuffer();
  if (mask.length !== width * height) throw new CanvaError('masque Canva de taille inattendue');
  const alpha = new Uint8Array(mask.buffer, mask.byteOffset, mask.length);
  let fg = 0;
  for (let i = 0; i < alpha.length; i += 16) if (alpha[i] >= 128) fg++;
  if (fg === 0) throw new CanvaError('Canva n’a trouvé aucune clé sur la photo.', 'no_foreground_found');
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
