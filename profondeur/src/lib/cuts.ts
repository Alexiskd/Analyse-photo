/**
 * Creux de la lame à partir du profil de hauteur :
 * - détection automatique : minima locaux assez profonds et assez marqués (proéminence), fond plat centré ;
 * - lecture aux positions du fabricant (1re coupe + pas, depuis la butée) ;
 * - ajout manuel à une position X.
 * Profondeur = hauteur nominale de la lame − hauteur restante au fond du creux.
 */
import { at } from './frame.ts';
import type { Cut, Frame } from './types.ts';

const percentile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))];
};

/** Hauteur nominale de la lame (non taillée) : 90e centile du profil hors épaulement et pointe. */
export function nominalHeight(h: Float64Array): number {
  const from = Math.floor(h.length * 0.02), to = Math.ceil(h.length * 0.92);
  const zone = Array.from(h.subarray(from, to)).filter(Number.isFinite);
  return zone.length ? percentile(zone, 0.9) : 0;
}

/** Fond du creux le plus proche de x : minimum dans ±half, centre du palier au minimum. */
export function cutAt(h: Float64Array, f: Frame, nominal: number, x: number, half: number, source: Cut['source'], index = 0): Cut | null {
  const a = Math.max(0, Math.floor(x - half)), b = Math.min(h.length - 1, Math.ceil(x + half));
  if (b < a) return null;
  let min = Infinity;
  for (let k = a; k <= b; k++) if (h[k] < min) min = h[k];
  if (!Number.isFinite(min)) return null;
  const tol = Math.max(0.35, nominal * 0.01);
  let lo = -1, hi = -1;
  // Palier contigu au minimum le plus proche de x.
  let best = -1;
  for (let k = a; k <= b; k++) if (h[k] <= min + tol && (best < 0 || Math.abs(k - x) < Math.abs(best - x))) best = k;
  lo = hi = best;
  while (lo > a && h[lo - 1] <= min + tol) lo--;
  while (hi < b && h[hi + 1] <= min + tol) hi++;
  let s = source === 'fabricant' ? x : (lo + hi) / 2;
  let bottom = min;
  // Creux en V : le lissage arrondit la pointe ; on la retrouve à l'intersection des deux flancs.
  let nlo = best, nhi = best;
  while (nlo > a && h[nlo - 1] <= min + 0.35) nlo--;
  while (nhi < b && h[nhi + 1] <= min + 0.35) nhi++;
  if (nhi - nlo <= 2) {
    const v = flankApex(h, lo, hi, min, nominal);
    if (v && v.t < min && v.t > min - 2.5) {
      bottom = v.t;
      if (source !== 'fabricant') s = v.s;
    }
  }
  return { index, xPx: s, bottomPx: bottom, depthPx: nominal - bottom, point: at(f, s, bottom), source };
}

/** Droite h = p·s + q sur les positions de [i0, i1] dont la hauteur est dans [lo, hi]. */
function fitFlank(h: Float64Array, i0: number, i1: number, lo: number, hi: number): [number, number] | null {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let k = i0; k <= i1; k++) {
    if (!(h[k] >= lo && h[k] <= hi)) continue;
    n++; sx += k; sy += h[k]; sxx += k * k; sxy += k * h[k];
  }
  const den = n * sxx - sx * sx;
  if (n < 3 || !den) return null;
  const p = (n * sxy - sx * sy) / den;
  return [p, (sy - p * sx) / n];
}

function flankApex(h: Float64Array, lo: number, hi: number, min: number, nominal: number): { s: number; t: number } | null {
  const d = nominal - min;
  if (d < 3) return null;
  const bLo = min + 0.15 * d, bHi = min + 0.7 * d;
  // Flancs : on s'arrête au premier sommet de chaque côté.
  let a = lo;
  while (a > 0 && h[a - 1] >= h[a] && h[a - 1] <= bHi) a--;
  let b = hi;
  while (b < h.length - 1 && h[b + 1] >= h[b] && h[b + 1] <= bHi) b++;
  // Sans les 2 px arrondis près des sommets.
  const left = fitFlank(h, a + 2, lo, bLo, bHi);
  const right = fitFlank(h, hi, b - 2, bLo, bHi);
  if (!left || !right || left[0] >= -0.1 || right[0] <= 0.1) return null;
  const s = (right[1] - left[1]) / (left[0] - right[0]);
  if (s < a || s > b) return null;
  return { s, t: left[0] * s + left[1] };
}

/** Creux détectés automatiquement, de la butée vers la pointe. */
export function detectCuts(h: Float64Array, f: Frame, nominal: number): Cut[] {
  const n = h.length;
  if (n < 10 || !(nominal > 2)) return [];
  const thr = Math.max(1.5, nominal * 0.04);
  const prom = Math.max(1.5, nominal * 0.05);
  const r = 2;
  const cands: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (nominal - h[i] < thr) continue;
    let isMin = true;
    for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r) && isMin; k++) if (h[k] < h[i] || (h[k] === h[i] && k < i)) isMin = false;
    if (!isMin) continue;
    // Proéminence : remontée minimale des deux côtés avant de trouver plus bas.
    let left = h[i], right = h[i];
    for (let k = i - 1; k >= 0 && h[k] >= h[i]; k--) left = Math.max(left, h[k]);
    for (let k = i + 1; k < n && h[k] >= h[i]; k++) right = Math.max(right, h[k]);
    if (Math.min(left, right) - h[i] >= prom) cands.push(i);
  }
  // Deux minima trop proches (même creux) : on garde le plus bas.
  const minSep = Math.max(4, nominal * 0.2);
  const kept: number[] = [];
  for (const i of cands) {
    const j = kept[kept.length - 1];
    if (j !== undefined && i - j < minSep) { if (h[i] < h[j]) kept[kept.length - 1] = i; } else kept.push(i);
  }
  const half = Math.max(3, nominal * 0.15);
  return kept
    .map((i) => cutAt(h, f, nominal, i, half, 'auto'))
    .filter((c): c is Cut => !!c)
    .map((c, k) => ({ ...c, index: k + 1 }));
}

/** Lecture aux positions du fabricant (px depuis la butée). */
export function cutsAtPositions(h: Float64Array, f: Frame, nominal: number, positionsPx: number[], halfPx: number): Cut[] {
  return positionsPx
    .map((x, k) => (x >= 0 && x < h.length ? cutAt(h, f, nominal, x, halfPx, 'fabricant', k + 1) : null))
    .filter((c): c is Cut => !!c);
}

/** Renumérote de la butée vers la pointe. */
export const renumber = (cuts: Cut[]): Cut[] => [...cuts].sort((a, b) => a.xPx - b.xPx).map((c, k) => ({ ...c, index: k + 1 }));

/** Niveau de profondeur (pas du fabricant) ; écart > 25 % du pas = à vérifier. */
export function levelOf(depthMm: number, stepMm: number): { level: number; deviationMm: number; doubtful: boolean } {
  const level = Math.round(depthMm / stepMm);
  const deviationMm = depthMm - level * stepMm;
  return { level, deviationMm, doubtful: Math.abs(deviationMm) > 0.25 * stepMm };
}
