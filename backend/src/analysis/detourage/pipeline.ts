/**
 * Détourage local complet, en TypeScript pur (sans sharp ni Node) : utilisable par le serveur et, à l'identique,
 * dans le navigateur (outil de détourage côté frontend). Gomme de fond à la taille de travail (1 200 px), complément
 * par les contours, bord affiné, filtre de surface, ombre portée retirée, puis masque agrandi à la taille de la photo
 * et bord repris en pleine résolution.
 */
import { eraseBackground } from './bg-eraser';
import { resizeArea, rgbToGray } from '../mesure/vision';
import { workChannels } from '../mesure/segmentation';
import { filterSurface, refineMaskEdges } from './surface-filter';
import { cutShadow, type ShadowOptions, type ShadowReport } from './shadow-cut';
import { type EdgeCompleteReport, completeFromEdges } from './edge-complete';
import { type FloodReport, borderFloodMask } from './border-flood';
import { refineEdgesFullRes } from './edge-fullres';

export const WORK_EDGE = 1200;

export interface DetourageLocal {
  /** Masque alpha (0 = fond, 255 = clé) aux dimensions de la photo. */
  alpha: Uint8Array;
  /** Masque binaire à la taille de travail. */
  work: { mask: Uint8Array; width: number; height: number; scale: number };
  ms: Record<string, number>;
  shadow: ShadowReport;
  complement: EdgeCompleteReport;
  flood: FloodReport;
}

/** Agrandissement bilinéaire d'un masque 0/255 (taille de travail → taille de la photo). */
export function upscaleMask(small: Uint8Array, sw: number, sh: number, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  const kx = sw / width, ky = sh / height;
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(sh - 1, (y + 0.5) * ky - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, Math.min(sw - 1, (x + 0.5) * kx - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const a = small[y0 * sw + x0] * (1 - tx) + small[y0 * sw + x1] * tx;
      const b = small[y1 * sw + x0] * (1 - tx) + small[y1 * sw + x1] * tx;
      out[y * width + x] = Math.round(a * (1 - ty) + b * ty);
    }
  }
  return out;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function detourerLocal(rgb: Uint8Array, width: number, height: number, opts?: ShadowOptions): DetourageLocal {
  const t0 = now();
  const scale = Math.min(1, WORK_EDGE / Math.max(width, height));
  const gray = resizeArea(rgbToGray(rgb, width, height), scale);
  const channels = workChannels(rgb, width, height, scale);
  // Fond uni clair : diffusion depuis le bord (rapide) ; sinon gomme complète, complétée par ce masque.
  const flood = borderFloodMask(channels, gray);
  const mask = flood.mask && flood.report.rapide ? flood.mask : eraseBackground(channels, gray).mask;
  if (flood.mask && mask !== flood.mask) for (let i = 0; i < mask.length; i++) if (flood.mask[i]) mask[i] = 1;
  const complement = completeFromEdges(mask, gray);
  if (flood.trous) for (let i = 0; i < mask.length; i++) if (flood.trous[i]) mask[i] = 0;
  const t1 = now();
  refineMaskEdges(mask, gray, gray.width, gray.height);
  filterSurface(mask, gray.width, gray.height);
  const t2 = now();
  const shadow = cutShadow(mask, gray, opts);
  if (shadow.removedPx) filterSurface(mask, gray.width, gray.height);
  const t3 = now();
  const small = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) small[i] = mask[i] ? 255 : 0;
  const alpha = scale < 1 ? upscaleMask(small, gray.width, gray.height, width, height) : small;
  if (scale < 1) refineEdgesFullRes(alpha, rgb, width, height, scale);
  const t4 = now();
  let fg = 0;
  for (let i = 0; i < alpha.length; i += 16) if (alpha[i] >= 128) fg++;
  if (fg === 0) throw new Error('Aucune clé trouvée par la gomme de fond.');
  const r = (v: number) => Math.round(v);
  return {
    alpha,
    work: { mask, width: gray.width, height: gray.height, scale },
    ms: { gomme: r(t1 - t0), bord: r(t2 - t1), ombre: r(t3 - t2), masque: r(t4 - t3), total: r(now() - t0) },
    shadow,
    complement,
    flood: flood.report,
  };
}
