/**
 * Suppression de l'arrière-plan par le moteur de base, local et sans API : la gomme de fond (bg-eraser.ts).
 * Modèle couleur du fond par tuiles, teinte, reflets et texture du métal ; l'ombre portée (inclinaison de la caméra)
 * gardée collée à la clé est ensuite retirée par shadow-cut.ts (poids fixes).
 * Le masque obtenu (taille de travail, 1 200 px) est agrandi à la taille de la photo.
 */
import sharp from 'sharp';
import { ShadowOptions, ShadowReport } from './shadow-cut';
import { EdgeCompleteReport } from './edge-complete';
import { FloodReport } from './border-flood';
import { detourerLocal } from './pipeline';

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
  // Même détourage que dans le navigateur (pipeline.ts, TypeScript pur) ; sharp ne sert qu'à la vignette.
  const d = detourerLocal(rgb, width, height, opts);
  const { mask, width: ww, height: wh } = d.work;
  const small = Buffer.alloc(mask.length);
  for (let i = 0; i < mask.length; i++) small[i] = mask[i] ? 255 : 0;
  const thumbScale = Math.min(1, 240 / Math.max(ww, wh));
  const thumbnail = await sharp(small, { raw: { width: ww, height: wh, channels: 1 } })
    .resize(Math.max(1, Math.round(ww * thumbScale)), Math.max(1, Math.round(wh * thumbScale)))
    .png()
    .toBuffer()
    .then((b) => `data:image/png;base64,${b.toString('base64')}`)
    .catch(() => '');
  return { alpha: d.alpha, shadow: d.shadow, complement: d.complement, flood: d.flood, thumbnail, work: d.work, ms: d.ms };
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
