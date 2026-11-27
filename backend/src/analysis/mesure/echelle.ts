/**
 * Outil 8 — échelle en mm, vérifiée par DEUX cotes de la référence :
 * - X : longueur butée → pointe (mm) ÷ longueur mesurée le long de l'axe X (px) ;
 * - Y : largeur plat → dent (mm) ÷ largeur mesurée perpendiculairement à la lame (px) : du dos (bas des colonnes,
 *   médiane) à la dent la plus haute (95e centile des hauts de colonnes), sur la lame (10 % → 90 % butée → pointe).
 * Écart X / Y : |mm/px Y ÷ mm/px X − 1| (perspective, clé inclinée, cote fausse) ; cohérente sous 4 %.
 * Facteur final = facteur appris de la référence (cleservia) × exp(perceptron « echelle/correction »).
 */
import type { Point } from '../analysis.types';
import type { Segmentation } from './segmentation';

export interface EchelleRef {
  libelle: string;
  longueurMm: number | null;
  largeurMm: number | null;
  /** Facteur appris de la référence (avis « échelle » du questionnaire), 1 par défaut. */
  facteur: number;
}

export interface Echelle {
  reference: string;
  mmPerPx: number;
  mmPerPxY: number;
  /** Mesures sur la photo (px) : longueur butée → pointe, largeur plat → dent. */
  longueurPx: number;
  largeurPx: number;
  /** Écart entre les deux échelles (%) ; null avec une seule cote. */
  ecartPct: number | null;
  coherente: boolean;
  /** Facteur total appliqué (référence × perceptron). */
  facteur: number;
}

const percentile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.round((s.length - 1) * p))] : NaN;
};

/** Largeur plat → dent de la lame (px de la photo) dans le repère de l'axe X (origine au cran de butée, n vers les dents). */
export function bladeWidthPx(seg: Segmentation, componentId: number, origin: Point, u: Point, n: Point, lengthPx: number): number {
  const { width: w, height: h, labels, scale } = seg;
  const nb = Math.max(4, Math.round(lengthPx * scale));
  const hi = new Float64Array(nb).fill(-Infinity), lo = new Float64Array(nb).fill(Infinity);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== componentId) continue;
      const px = (x + 0.5) / scale - origin[0], py = (y + 0.5) / scale - origin[1];
      const s = px * u[0] + py * u[1];
      if (s < 0.1 * lengthPx || s > 0.9 * lengthPx) continue;
      const t = px * n[0] + py * n[1];
      const k = Math.min(nb - 1, Math.floor((s / lengthPx) * nb));
      if (t > hi[k]) hi[k] = t;
      if (t < lo[k]) lo[k] = t;
    }
  }
  const tops = Array.from(hi).filter(Number.isFinite), bottoms = Array.from(lo).filter(Number.isFinite);
  if (tops.length < 5) return NaN;
  return percentile(tops, 0.95) - percentile(bottoms, 0.5);
}

/** Échelle X / Y à partir des cotes de la référence (null sans cote utilisable). */
export function echelle(ref: EchelleRef, longueurPx: number, largeurPx: number, correction = 0): Echelle | null {
  const k = (ref.facteur > 0 ? ref.facteur : 1) * Math.exp(correction);
  const x = ref.longueurMm && longueurPx > 0 ? ref.longueurMm / longueurPx : null;
  const y = ref.largeurMm && Number.isFinite(largeurPx) && largeurPx > 0 ? ref.largeurMm / largeurPx : null;
  const base = x ?? y;
  if (!base) return null;
  const ecart = x && y ? Math.abs(y / x - 1) * 100 : null;
  return {
    reference: ref.libelle,
    mmPerPx: base * k,
    mmPerPxY: (y ?? base) * k,
    longueurPx: Math.round(longueurPx * 10) / 10,
    largeurPx: Number.isFinite(largeurPx) ? Math.round(largeurPx * 10) / 10 : 0,
    ecartPct: ecart === null ? null : Math.round(ecart * 10) / 10,
    coherente: ecart === null || ecart < 4,
    facteur: Math.round(k * 10000) / 10000,
  };
}
