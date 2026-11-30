/**
 * Suppression de l'arrière-plan par le moteur de base, local et sans API : la gomme de fond (bg-eraser.ts).
 * Modèle couleur du fond par tuiles, teinte, reflets et texture du métal ; l'ombre portée (inclinaison de la caméra)
 * gardée collée à la clé est ensuite retirée par shadow-cut.ts (poids fixes).
 * Le masque obtenu (taille de travail, 1 200 px) est agrandi à la taille de la photo.
 */
import sharp from 'sharp';
import { eraseBackground } from './bg-eraser';
import { resizeArea, rgbToGray } from '../mesure/vision';
import { workChannels } from '../mesure/segmentation';
import { filterSurface, refineMaskEdges } from './surface-filter';
import { cutShadow, ShadowOptions, ShadowReport } from './shadow-cut';
import { EdgeCompleteReport, completeFromEdges } from './edge-complete';
import { FloodReport, borderFloodMask } from './border-flood';
import { refineEdgesFullRes } from './edge-fullres';

const WORK_EDGE = 1200;

export interface BackgroundResult {
  alpha: Uint8Array;
  /** Masque binaire à la taille de travail (segmentation directe, masque d'affichage). */
  work: { mask: Uint8Array; width: number; height: number; scale: number };
  /** Durées des étapes (ms) : gomme, bord + surface, ombre, agrandissement, total. */
  ms: Record<string, number>;
  shadow: ShadowReport;
  /** Complément du masque par les contours (métal brillant sur fond clair). */
  complement: EdgeCompleteReport;
  /** Détourage de secours « fond uni clair » (diffusion depuis le bord). */
  flood: FloodReport;
  /** Vignette PNG du détourage (rendu enregistré pour l'apprentissage), en data URL. */
  thumbnail: string;
}

/** Masque alpha (0 = fond, 255 = clé) aux dimensions de la photo, par la gomme de fond locale. */
export async function removeBackground(rgb: Uint8Array, width: number, height: number, opts?: ShadowOptions): Promise<Uint8Array> {
  return (await removeBackgroundDetailed(rgb, width, height, opts)).alpha;
}

/** Détourage + rapport du retrait d'ombre (paramètres et rendu de la photo). */
export async function removeBackgroundDetailed(rgb: Uint8Array, width: number, height: number, opts?: ShadowOptions): Promise<BackgroundResult> {
  // Calcul lourd (~0,5 s) laissé après l'envoi de la réponse : la photo s'affiche d'abord.
  await new Promise((r) => setImmediate(r));
  const t0 = performance.now();
  const scale = Math.min(1, WORK_EDGE / Math.max(width, height));
  const gray = resizeArea(rgbToGray(rgb, width, height), scale);
  const channels = workChannels(rgb, width, height, scale);
  // Fond uni clair (photo de catalogue, scan) : le fond relié au bord est retiré par diffusion (quelques ms).
  const flood = borderFloodMask(channels, gray);
  // Fond de studio (blanc uniforme, sans ombre, clé d'une seule pièce) : ce masque suffit — la gomme par coupe minimale,
  // l'étape la plus lente du détourage (10 à 30 s sur le serveur gratuit), est sautée. Sinon gomme complète, à laquelle
  // le masque du fond uni est ajouté (clé grise de la couleur du fond, gomme en miettes).
  const mask = flood.mask && flood.report.rapide ? flood.mask : eraseBackground(channels, gray).mask;
  if (flood.mask && mask !== flood.mask) for (let i = 0; i < mask.length; i++) if (flood.mask[i]) mask[i] = 1;
  // Métal brillant sur fond clair (flanc de lame, tête ronde) : complété par le contour fermé de la clé.
  const complement = completeFromEdges(mask, gray);
  // Le trou d'anneau reconnu par le fond uni reste un trou (le complément referme tout contour fermé).
  if (flood.trous) for (let i = 0; i < mask.length; i++) if (flood.trous[i]) mask[i] = 0;
  const t1 = performance.now();
  // Bord affiné au mi-niveau métal / fond (même méthode que les repères), puis filtre de surface : trous bouchés,
  // îlots retirés, contour dé-crénelé (surface de la tête mieux détectée).
  refineMaskEdges(mask, gray, gray.width, gray.height);
  filterSurface(mask, gray.width, gray.height);
  const t2 = performance.now();
  // Ombre portée collée à la clé (bande lisse d'épaisseur régulière) : retirée, puis contour re-filtré.
  const shadow = cutShadow(mask, gray, opts);
  if (shadow.removedPx) filterSurface(mask, gray.width, gray.height);
  const t3 = performance.now();
  const small = Buffer.alloc(mask.length);
  for (let i = 0; i < mask.length; i++) small[i] = mask[i] ? 255 : 0;
  const full = await sharp(small, { raw: { width: gray.width, height: gray.height, channels: 1 } })
    .resize(width, height, { fit: 'fill', kernel: 'linear' })
    .extractChannel(0)
    .raw()
    .toBuffer();
  if (full.length !== width * height) throw new Error('masque de taille inattendue');
  const alpha = new Uint8Array(full.buffer, full.byteOffset, full.length);
  // Détourage précis : bord du masque repris à la pleine résolution de la photo (sous-pixel, anticrénelé).
  if (scale < 1) refineEdgesFullRes(alpha, rgb, width, height, scale);
  const t4 = performance.now();
  let fg = 0;
  for (let i = 0; i < alpha.length; i += 16) if (alpha[i] >= 128) fg++;
  if (fg === 0) throw new Error('Aucune clé trouvée par la gomme de fond.');
  const thumbScale = Math.min(1, 240 / Math.max(gray.width, gray.height));
  const thumbnail = await sharp(small, { raw: { width: gray.width, height: gray.height, channels: 1 } })
    .resize(Math.max(1, Math.round(gray.width * thumbScale)), Math.max(1, Math.round(gray.height * thumbScale)))
    .png()
    .toBuffer()
    .then((b) => `data:image/png;base64,${b.toString('base64')}`)
    .catch(() => '');
  const r = (v: number) => Math.round(v);
  return {
    alpha,
    shadow,
    complement,
    flood: flood.report,
    thumbnail,
    work: { mask, width: gray.width, height: gray.height, scale },
    ms: { gomme: r(t1 - t0), bord: r(t2 - t1), ombre: r(t3 - t2), masque: r(t4 - t3), total: r(performance.now() - t0) },
  };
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
