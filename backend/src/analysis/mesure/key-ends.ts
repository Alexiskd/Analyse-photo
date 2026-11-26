/**
 * Placement automatique du cran de butée et de la pointe de la clé (sans appui de l'utilisateur).
 *
 * Dans le repère de la clé (keyFrame : X de la tête vers la pointe, Y du dos vers les entailles), la silhouette
 * détourée est découpée en colonnes de 1 px le long de X ; pour chaque colonne on garde le haut (côté entailles).
 * - Pointe : extrémité de la silhouette le long de X ; point au milieu de la dernière colonne de 1 px.
 * - Cran de butée : la plus forte marche ascendante du contour haut, c'est-à-dire la discontinuité
 *   dominante de la silhouette (l'épaulement de la tête, côté entailles, qui bute contre le cylindre).
 *   Aucun seuil, centile ni fenêtre pondérée : la marche dominante se désigne par sa taille elle-même ;
 *   les entailles, graduelles et peu profondes, ne peuvent pas l'emporter sur le saut de hauteur de la tête.
 * Les deux points sont ensuite donnés au moteur d'axes X,Y (scaleFromEnds, mode « butée ») : mêmes accroches
 * et même axe X collé au bas de la tête qu'un placement manuel.
 */
import { Point } from '../analysis.types';
import { ScaleEnds, scaleFromEnds } from './scale-ends';
import { Segmentation, keyFrame } from './segmentation';

export interface KeyEnds {
  /** Axes X,Y du cran de butée à la pointe (comme après deux appuis manuels). */
  ends: ScaleEnds;
  /** Cran de butée et pointe trouvés, en pixels de la photo originale. */
  butee: Point;
  tip: Point;
  /** Épaulement net trouvé (sinon cran de butée estimé au tiers de la longueur, côté tête). */
  shoulderFound: boolean;
  /** Confiance 0 → 1 : 1 si l'épaulement est trouvé, 0.3 pour la butée estimée au tiers. */
  confidence: number;
}

/**
 * Plus forte discontinuité du contour haut : saut de hauteur de la colonne k par rapport à la plus basse des
 * trois colonnes précédentes, en valeur absolue (la tête est un épaulement dans un sens comme dans l'autre,
 * selon l'orientation de la clé). Sans pondération ni seuil : l'épaulement de la tête est la marche la plus
 * haute de la silhouette ; les entailles sont des marches graduelles et faibles. −1 si aucune marche.
 */
export function shoulderStepIndex(hi: Float64Array, nb: number): number {
  let best = -1, bestJump = 0;
  for (let k = 3; k < nb; k++) {
    if (!Number.isFinite(hi[k])) continue;
    const before = Math.min(hi[k - 1], hi[k - 2], hi[k - 3]);
    if (!Number.isFinite(before)) continue;
    const jump = Math.abs(hi[k] - before);
    if (jump > bestJump) {
      bestJump = jump;
      best = k;
    }
  }
  return bestJump > 0 ? best : -1;
}

export function autoKeyEnds(seg: Segmentation): KeyEnds | null {
  const f = keyFrame(seg);
  if (!f) return null;
  const { width: w, height: h, labels, scale } = seg;
  const [ux, uy] = f.u;
  const [nx, ny] = f.n;
  const ox = f.origin[0] * scale, oy = f.origin[1] * scale;
  // Silhouette dans le repère de la clé (px de travail).
  let sMin = Infinity, sMax = -Infinity;
  const ss: number[] = [], ts: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== f.componentId) continue;
      const s = (x - ox) * ux + (y - oy) * uy;
      const t = (x - ox) * nx + (y - oy) * ny;
      ss.push(s);
      ts.push(t);
      if (s < sMin) sMin = s;
      if (s > sMax) sMax = s;
    }
  }
  const L = sMax - sMin;
  if (!(L > 20)) return null;
  const nb = Math.floor(L) + 1;
  const hi = new Float64Array(nb).fill(-Infinity), lo = new Float64Array(nb).fill(Infinity);
  for (let i = 0; i < ss.length; i++) {
    const k = Math.min(nb - 1, Math.floor(ss[i] - sMin));
    if (ts[i] > hi[k]) hi[k] = ts[i];
    if (ts[i] < lo[k]) lo[k] = ts[i];
  }
  const toImg = (s: number, t: number): Point => [(ox + s * ux + t * nx) / scale, (oy + s * uy + t * ny) / scale];

  // Pointe : extrémité de la silhouette (s = sMax) ; point au milieu de cette colonne, sans fenêtre pondérée.
  const kTip = nb - 1;
  const tipT = Number.isFinite(hi[kTip]) && Number.isFinite(lo[kTip]) ? (hi[kTip] + lo[kTip]) / 2 : 0;
  const tip = toImg(sMax, tipT);

  // Cran de butée : la plus forte marche ascendante du contour haut (l'épaulement de la tête, au-dessus du
  // haut de la lame). Le point est posé sur le contour haut de la colonne côté lame, juste sous la marche ;
  // sans marche (pas d'épaulement), la butée reste estimée au tiers de la longueur, côté tête.
  const shoulder = shoulderStepIndex(hi, nb);
  const shoulderFound = shoulder > 0;
  const sButee = shoulderFound ? sMin + shoulder : sMin + L / 3;
  // Niveau du point : le bas des deux niveaux de la marche (le haut de la lame), quel que soit le sens.
  const buteeT = shoulderFound
    ? Math.min(hi[Math.max(0, shoulder - 1)], hi[Math.min(nb - 1, shoulder)])
    : Number.isFinite(hi[Math.max(0, Math.min(nb - 1, Math.floor(sButee - sMin)))])
      ? hi[Math.max(0, Math.min(nb - 1, Math.floor(sButee - sMin)))]
      : 0;
  const butee = toImg(sButee, Number.isFinite(buteeT) ? buteeT : 0);

  const ends = scaleFromEnds(seg, butee, tip, null, 'butee');
  if (!ends) return null;
  // Confiance fonctionnelle (aucune formule pondérée) : épaulement trouvé, ou butée estimée.
  const confidence = shoulderFound ? 1 : 0.3;
  return { ends, butee, tip, shoulderFound, confidence };
}

/**
 * Bas de la tête de la clé : décalage le long de Y (px de la photo originale, depuis l'origine du keyFrame)
 * du point le plus bas de la tête (côté dos, opposé aux entailles). Minimum robuste (3e plus basse colonne)
 * sur les colonnes de la tête, avant l'épaulement (ou le premier tiers sans épaulement net).
 * L'ombre portée sous la lame ne compte pas : les repères et l'axe X s'y posent au lieu du bas de l'ombre.
 */
export function headBottomOffset(seg: Segmentation, f = keyFrame(seg)): number | null {
  if (!f) return null;
  const { width: w, height: h, labels, scale } = seg;
  const [ux, uy] = f.u;
  const [nx, ny] = f.n;
  const ox = f.origin[0] * scale, oy = f.origin[1] * scale;
  const sMin = f.xMin * scale, sMax = f.xMax * scale;
  const L = sMax - sMin;
  if (!(L > 20)) return null;
  const nb = Math.floor(L) + 1;
  const hi = new Float64Array(nb).fill(-Infinity), lo = new Float64Array(nb).fill(Infinity);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== f.componentId) continue;
      const s = (x - ox) * ux + (y - oy) * uy;
      const t = (x - ox) * nx + (y - oy) * ny;
      const k = Math.min(nb - 1, Math.max(0, Math.floor(s - sMin)));
      if (t > hi[k]) hi[k] = t;
      if (t < lo[k]) lo[k] = t;
    }
  }
  const shoulder = shoulderIndex(hi, lo, nb);
  const end = shoulder > 0 ? shoulder : Math.floor(nb / 3);
  const mins: number[] = [];
  for (let k = 0; k < end; k++) if (Number.isFinite(lo[k])) mins.push(lo[k]);
  if (mins.length < 5) return null;
  mins.sort((a, b) => a - b);
  return mins[Math.min(2, mins.length - 1)] / scale;
}

/** Indice de colonne de l'épaulement : la plus forte marche ascendante du contour haut, ou −1. */
export function shoulderIndex(hi: Float64Array, _lo: Float64Array, nb: number): number {
  void _lo;
  return shoulderStepIndex(hi, nb);
}

/**
 * Axe X collé à la clé : pour un axe de direction u (normale n, vers les entailles) passant par `origin`, décalage
 * le long de n qui rend l'axe tangent au bas de la tête de la clé (côté s < 0 du cran de butée ; toute la clé s'il
 * n'y a pas de tête de ce côté). Minimum robuste : 3e plus basse colonne de 1 px (un pixel isolé ne compte pas).
 * L'ombre portée sous la lame (côté s > 0) n'est pas prise en compte.
 */
export function bottomTangent(seg: Segmentation, origin: [number, number], u: [number, number], n: [number, number]): number | null {
  const f = keyFrame(seg);
  if (!f) return null;
  const { width: w, height: h, labels, scale } = seg;
  const lu = Math.hypot(u[0], u[1]) || 1, ln = Math.hypot(n[0], n[1]) || 1;
  const [ux, uy] = [u[0] / lu, u[1] / lu];
  const [nx, ny] = [n[0] / ln, n[1] / ln];
  const head = new Map<number, number>(), all = new Map<number, number>();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== f.componentId) continue;
      const px = x / scale - origin[0], py = y / scale - origin[1];
      const s = px * ux + py * uy, t = px * nx + py * ny;
      const k = Math.floor(s);
      if (!(all.get(k)! <= t)) all.set(k, t);
      if (s < 0 && !(head.get(k)! <= t)) head.set(k, t);
    }
  }
  const cols = head.size >= 5 ? head : all;
  if (cols.size < 5) return null;
  const mins = [...cols.values()].sort((a, b) => a - b);
  return mins[Math.min(2, mins.length - 1)];
}
