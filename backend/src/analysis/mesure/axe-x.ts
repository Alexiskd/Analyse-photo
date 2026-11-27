/**
 * Outil 6 — axe X des mesures, calculé côté serveur en même temps que le placement.
 *
 * - Direction : droite du dos de la lame (outil 3, moindres carrés robustes), orientée vers la pointe ; Y perpendiculaire,
 *   vers les dents.
 * - Position : collé au bas de la tête (tangent, 3e colonne la plus basse : un pixel isolé ne compte pas), mesuré
 *   perpendiculairement à la vraie lame ; décalage appris par le perceptron « axe/decalage » (entrées « dos »).
 * - Origine : au cran de butée projeté sur l'axe ; longueur jusqu'à la pointe projetée.
 * Caractéristiques « dos » (6 valeurs) pour les perceptrons de l'axe :
 *   0. résidu du dos ÷ largeur de la clé        3. ombre présente (0 / 1)
 *   1. (dos − bas de la tête) ÷ largeur         4. part des colonnes du dos gardées par l'ajustement
 *   2. |correction d'angle| ÷ 10°               5. largeur de la clé ÷ longueur
 */
import type { Point } from '../analysis.types';
import type { BottomAlign } from './bottom-align';
import type { Segmentation } from './segmentation';

export const DOS_FEATURES = ['résidu du dos', 'dos − tête', 'correction d’angle', 'ombre', 'part du dos gardée', 'largeur ÷ longueur'];

export interface AxeX {
  origin: Point;
  u: Point;
  n: Point;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  lengthPx: number;
  /** Bas de la tête et droite du dos, le long de Y depuis le cran de butée (px de la photo). */
  teteOffsetPx: number;
  dosOffsetPx: number;
  /** Décalage appris appliqué (px). */
  apprisPx: number;
  /** Un point de la droite du dos de la lame (px de la photo). */
  dosPoint: Point;
  features: number[];
}

const r3 = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0);

/**
 * Axe X à partir du cran de butée, de la pointe et de la droite du dos. `learned(features)` : décalage appris en
 * fraction de la largeur de la clé (null tant que le perceptron n'a rien appris).
 */
export function axeX(seg: Segmentation, componentId: number, butee: Point, tip: Point, al: BottomAlign, learned?: (f: number[]) => number | null): AxeX | null {
  const { width: w, height: h, labels, scale } = seg;
  const [ux, uy] = al.u, [nx, ny] = al.n;
  const cols = new Map<number, number>();
  let xMin = Infinity, xMax = -Infinity, tMin = Infinity, tMax = -Infinity;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== componentId) continue;
      const px = (x + 0.5) / scale - butee[0], py = (y + 0.5) / scale - butee[1];
      const s = px * ux + py * uy, t = px * nx + py * ny;
      if (s < xMin) xMin = s;
      if (s > xMax) xMax = s;
      if (t < tMin) tMin = t;
      if (t > tMax) tMax = t;
      // Tête : côté s < 0 du cran de butée ; bas de chaque colonne de 1 px de travail.
      if (s < 0) {
        const k = Math.floor(s * scale);
        const cur = cols.get(k);
        if (cur === undefined || t < cur) cols.set(k, t);
      }
    }
  }
  if (!Number.isFinite(xMax)) return null;
  const mins = [...cols.values()].sort((a, b) => a - b);
  const tete = mins.length >= 5 ? mins[Math.min(2, mins.length - 1)] : tMin;
  const dos = (al.point[0] - butee[0]) * nx + (al.point[1] - butee[1]) * ny;
  const W = Math.max(1, tMax - tMin);
  const lengthPx = (tip[0] - butee[0]) * ux + (tip[1] - butee[1]) * uy;
  const features = [
    r3(al.residuPx / W),
    r3((dos - tete) / W),
    r3(Math.abs(al.correctionDeg) / 10),
    seg.shadow?.present ? 1 : 0,
    r3(al.attendus ? al.points / al.attendus : 0),
    r3(lengthPx > 0 ? W / lengthPx : 0),
  ];
  const k = learned?.(features) ?? null;
  const apprisPx = k === null ? 0 : k * W;
  const off = tete + apprisPx;
  const origin: Point = [butee[0] + off * nx, butee[1] + off * ny];
  return {
    origin,
    u: al.u,
    n: al.n,
    xMin: xMin,
    xMax: lengthPx,
    yMin: 0,
    yMax: Math.max(1, tMax - off),
    lengthPx,
    teteOffsetPx: r3(tete),
    dosOffsetPx: r3(dos),
    apprisPx: r3(apprisPx),
    dosPoint: al.point,
    features,
  };
}
