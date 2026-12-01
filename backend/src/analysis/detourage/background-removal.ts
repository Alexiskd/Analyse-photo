/**
 * Repérage de la clé (plus de détourage) : masque de la clé par écart au fond et seuil d'Otsu (reperage.ts), à la
 * taille de travail (1 200 px), agrandi à la taille de la photo. Sert au placement, au profil dense et aux mesures ;
 * la photo est affichée telle quelle.
 */
import sharp from 'sharp';
import { ShadowReport } from './shadow-cut';
import { EdgeCompleteReport } from './edge-complete';
import { FloodReport } from './border-flood';
import { upscaleMask } from './pipeline';
import { MethodeReperage, ReperageOptions, reperageCle } from './reperage';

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
  /** Repérage retenu parmi les candidats et plausibilité de chacun (indicateur de confiance du détourage). */
  reperage: { methode: MethodeReperage; confiance: number; candidats: Array<{ methode: MethodeReperage; plausibilite: number }> };
  /** Vignette PNG du détourage (rendu enregistré pour l'apprentissage), en data URL. */
  thumbnail: string;
}

/** Masque alpha (0 = fond, 255 = clé) aux dimensions de la photo, par la gomme de fond locale. */
export async function removeBackground(rgb: Uint8Array, width: number, height: number, opts?: ReperageOptions): Promise<Uint8Array> {
  return (await removeBackgroundDetailed(rgb, width, height, opts)).alpha;
}

/** Détourage + rapport du retrait d'ombre (paramètres et rendu de la photo). */
export async function removeBackgroundDetailed(rgb: Uint8Array, width: number, height: number, opts: ReperageOptions = {}): Promise<BackgroundResult> {
  // Laissé après l'envoi de la réponse : la photo s'affiche d'abord.
  await new Promise((r) => setImmediate(r));
  // Plus de détourage : la clé est seulement repérée (écart au fond + seuil d'Otsu, reperage.ts), en quelques ms.
  const r = reperageCle(rgb, width, height, opts);
  const small = new Uint8Array(r.mask.length);
  for (let i = 0; i < small.length; i++) small[i] = r.mask[i] ? 255 : 0;
  const alpha = r.scale < 1 ? upscaleMask(small, r.width, r.height, width, height) : small;
  let fg = 0;
  for (let i = 0; i < alpha.length; i += 16) if (alpha[i] >= 128) fg++;
  if (fg === 0) throw new Error('Aucune clé repérée sur la photo.');
  const thumbScale = Math.min(1, 240 / Math.max(r.width, r.height));
  const thumbnail = await sharp(Buffer.from(small), { raw: { width: r.width, height: r.height, channels: 1 } })
    .resize(Math.max(1, Math.round(r.width * thumbScale)), Math.max(1, Math.round(r.height * thumbScale)))
    .png()
    .toBuffer()
    .then((b) => `data:image/png;base64,${b.toString('base64')}`)
    .catch(() => '');
  return {
    alpha,
    work: { mask: r.mask, width: r.width, height: r.height, scale: r.scale },
    ms: { reperage: r.ms, total: r.ms },
    // Ombre séparée de la clé : pixels retirés enregistrés dans cleservia (rendu.removedPx).
    shadow: { sides: [], removedPx: r.ombrePx, features: [], columns: 0 } as unknown as ShadowReport,
    complement: { addedPx: 0, applied: false, reason: 'repérage sans détourage' },
    flood: { applicable: false },
    reperage: { methode: r.methode, confiance: r.confiance, candidats: r.candidats },
    thumbnail,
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
