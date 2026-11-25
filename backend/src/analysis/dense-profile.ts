/**
 * Profil dense de la lame : entre le cran de butée (X = 0) et la pointe (X = longueur), un repère parallèle à Y
 * (perpendiculaire à l'axe X, l'horizontale de la clé) tous les `step` px, du bas du découpage de la clé au contour
 * des entailles (bords affinés sur le pixel derrière). Les hauteurs restent mesurées depuis l'axe X. Toute la surface de la lame est couverte ; les hauteurs mesurées donnent les creux et leurs
 * statistiques (nombre, profondeur moyenne / médiane / min / max / écart-type, largeur, espacement, surface retirée).
 */
import { Point } from './analysis.types';
import { Segmentation, keyFrame, refineEdge, refineEdgeBehind } from './segmentation';
import { Gray } from './vision';

export interface DenseRequest {
  /** Origine des axes (cran de butée, sur l'axe X), axe X (u) et axe Y (n), longueur cran → pointe (px). */
  origin: Point;
  u: Point;
  n: Point;
  lengthPx: number;
  /** Pas entre deux repères (px, défaut 1 : un repère par pixel). */
  stepPx?: number;
  mmPerPx?: number | null;
  /** Échelle de l'axe Y (profondeurs) ; défaut mmPerPx. */
  mmPerPxY?: number | null;
}

export interface DenseLine {
  /** Position le long de X depuis le cran (px). */
  x: number;
  /** Pied du repère sur le bas du découpage de la clé et haut sur le contour des entailles (px de la photo). */
  base: Point;
  top: Point;
  /** Hauteur du contour des entailles au-dessus de l'axe X (sert au calcul des creux). */
  heightPx: number;
}

export interface Creux {
  index: number;
  /** Début, fond et fin du creux le long de X (px depuis le cran). */
  xStartPx: number;
  xBottomPx: number;
  xEndPx: number;
  /** Fond du creux (px de la photo). */
  bottom: Point;
  depthPx: number;
  widthPx: number;
  /** Surface retirée (px²) : entre la hauteur nominale et le profil, sur la largeur du creux. */
  areaPx2: number;
  xMm: number | null;
  depthMm: number | null;
  widthMm: number | null;
}

export interface DenseStats {
  count: number;
  unit: 'mm' | 'px';
  /** Hauteur nominale de lame (non taillée) et hauteur moyenne mesurée. */
  nominal: number;
  meanHeight: number;
  depthMean: number;
  depthMedian: number;
  depthMin: number;
  depthMax: number;
  depthStd: number;
  widthMean: number;
  /** Espacement moyen entre fonds de creux consécutifs. */
  spacingMean: number;
  /** Surface retirée par les creux (mm² ou px²) et part de la surface de lame non taillée (%). */
  removedArea: number;
  removedPercent: number;
}

export interface DenseProfile {
  stepPx: number;
  lines: DenseLine[];
  creux: Creux[];
  stats: DenseStats;
  message: string;
}

const percentile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] : 0;
};
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function denseProfile(seg: Segmentation, gray: Gray, req: DenseRequest): DenseProfile | null {
  const kf = keyFrame(seg);
  if (!kf) return null;
  const { width: w, height: h, labels, scale } = seg;
  const lu = Math.hypot(req.u[0], req.u[1]) || 1, ln = Math.hypot(req.n[0], req.n[1]) || 1;
  const u: Point = [req.u[0] / lu, req.u[1] / lu];
  // Repères toujours PERPENDICULAIRES à la clé : n est la normale exacte de X (u), orientée comme celle reçue
  // (du dos vers les entailles), même si les axes reçus ne sont pas parfaitement orthogonaux.
  const side = -u[1] * (req.n[0] / ln) + u[0] * (req.n[1] / ln) >= 0 ? 1 : -1;
  const n: Point = [-u[1] * side, u[0] * side];
  const L = req.lengthPx;
  if (!(L > 10)) return null;
  const step = Math.max(0.5, Math.min(20, req.stepPx ?? 1));
  const inKey = (p: Point) => {
    const x = Math.round(p[0] * scale), y = Math.round(p[1] * scale);
    return x >= 0 && y >= 0 && x < w && y < h && labels[y * w + x] === kf.componentId;
  };
  // Recherche le long de Y : jusqu'à 1,5 × la hauteur de la clé au-dessus de l'axe X.
  const reach = Math.max(20, (kf.yMax - kf.yMin) * 1.5);
  const dt = Math.max(0.5, 0.5 / scale);
  const lines: DenseLine[] = [];
  for (let x = 0; x <= L + 1e-6; x += step) {
    const base: Point = [req.origin[0] + x * u[0], req.origin[1] + x * u[1]];
    // En montant depuis l'axe X : premier point de métal (bas du découpage) et dernier (contour des entailles).
    let first = -1, last = -1;
    let seen = false;
    for (let t = 0; t <= reach; t += dt) {
      const p: Point = [base[0] + t * n[0], base[1] + t * n[1]];
      if (inKey(p)) { if (!seen) first = t; last = t; seen = true; }
      else if (seen && t - last > 6 * dt) break; // sortie nette du métal
    }
    if (last < 0) continue;
    // Limites exactes de la clé : chaque bord du découpage est affiné sur la photo en comparant le pixel de métal
    // au pixel « derrière » (hors du découpage), par le gradient de gris le long de Y.
    const top = refineEdge(gray, [base[0] + last * n[0], base[1] + last * n[1]], n[0], n[1], 2 / scale + 1, 3 / scale + 2);
    // Bas : l'ombre (ou le halo) gardée sous la clé est traversée — le vrai bord est le pic de gradient le plus haut
    // dont la bande jusqu'au bas du découpage est lisse (ombre), sur au plus 35 % de la hauteur.
    const low = refineEdgeBehind(gray, [base[0] + first * n[0], base[1] + first * n[1]], -n[0], -n[1], 2 / scale + 1, Math.max(8 / scale + 4, 0.35 * (last - first)));
    const tOf = (q: Point) => (q[0] - base[0]) * n[0] + (q[1] - base[1]) * n[1];
    const height = tOf(top);
    // Le repère part du bas du découpage (pas de l'axe X) et s'arrête au contour des entailles.
    const bottom: Point = tOf(low) >= 0 && tOf(low) < height ? low : [base[0] + Math.max(0, first) * n[0], base[1] + Math.max(0, first) * n[1]];
    lines.push({ x: r2(x), base: [r2(bottom[0]), r2(bottom[1])], top: [r2(top[0]), r2(top[1])], heightPx: r2(Math.max(0, height)) });
  }
  if (lines.length < 10) return null;

  // Hauteurs lissées (médiane sur 5), zone utile hors biseau de la pointe (8 % finaux).
  const hs = lines.map((l) => l.heightPx);
  const sm = hs.map((_, i) => percentile(hs.slice(Math.max(0, i - 2), i + 3), 0.5));
  const useTo = Math.floor(lines.length * 0.92);
  const nominal = percentile(sm.slice(0, useTo), 0.9);
  const thr = Math.max(2, nominal * 0.04);
  const mmX = req.mmPerPx && req.mmPerPx > 0 ? req.mmPerPx : null;
  const mmY = req.mmPerPxY && req.mmPerPxY > 0 ? req.mmPerPxY : mmX;

  const creux: Creux[] = [];
  let i = 0;
  while (i < useTo) {
    if (sm[i] >= nominal - thr) { i++; continue; }
    const a = i;
    while (i < useTo && sm[i] < nominal - thr) i++;
    const b = i - 1;
    // Creux fermé des deux côtés (pas l'épaulement ni le biseau) et d'au moins 3 repères.
    if (a === 0 || i >= useTo || b - a < 2) continue;
    let min = Infinity;
    for (let k = a; k <= b; k++) min = Math.min(min, sm[k]);
    let sum = 0, cnt = 0, area = 0;
    for (let k = a; k <= b; k++) {
      if (sm[k] <= min + 0.5) { sum += k; cnt++; }
      area += Math.max(0, nominal - sm[k]) * step;
    }
    const kb = Math.round(sum / cnt);
    const line = lines[kb];
    const depth = nominal - min;
    const width = lines[b].x - lines[a].x + step;
    creux.push({
      index: creux.length + 1,
      xStartPx: lines[a].x,
      xBottomPx: line.x,
      xEndPx: lines[b].x,
      bottom: line.top,
      depthPx: r2(depth),
      widthPx: r2(width),
      areaPx2: r2(area),
      xMm: mmX ? r3(line.x * mmX) : null,
      depthMm: mmY ? r3(depth * mmY) : null,
      widthMm: mmX ? r3(width * mmX) : null,
    });
  }

  const unit: 'mm' | 'px' = mmX ? 'mm' : 'px';
  const kx = mmX ?? 1, ky = mmY ?? 1;
  const depths = creux.map((c) => c.depthPx * ky);
  const mean = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);
  const dMean = mean(depths);
  const std = depths.length ? Math.sqrt(mean(depths.map((d) => (d - dMean) ** 2))) : 0;
  const spacings = creux.slice(1).map((c, k) => (c.xBottomPx - creux[k].xBottomPx) * kx);
  const removed = creux.reduce((s, c) => s + c.areaPx2, 0);
  const bladeArea = nominal * (lines[useTo - 1]?.x ?? L);
  const round = unit === 'mm' ? r3 : r2;
  const stats: DenseStats = {
    count: creux.length,
    unit,
    nominal: round(nominal * ky),
    meanHeight: round(mean(sm.slice(0, useTo)) * ky),
    depthMean: round(dMean),
    depthMedian: round(percentile(depths, 0.5)),
    depthMin: round(depths.length ? Math.min(...depths) : 0),
    depthMax: round(depths.length ? Math.max(...depths) : 0),
    depthStd: round(std),
    widthMean: round(mean(creux.map((c) => c.widthPx * kx))),
    spacingMean: round(mean(spacings)),
    removedArea: round(removed * kx * ky),
    removedPercent: bladeArea > 0 ? Math.round((removed / bladeArea) * 1000) / 10 : 0,
  };
  const u1 = unit === 'mm' ? ' mm' : ' px';
  const message = creux.length
    ? `${lines.length} repères du cran de butée à la pointe ; ${creux.length} creux, profondeur moyenne ${stats.depthMean}${u1} ` +
      `(min ${stats.depthMin}, max ${stats.depthMax}, écart-type ${stats.depthStd}), espacement moyen ${stats.spacingMean}${u1}.`
    : `${lines.length} repères du cran de butée à la pointe ; aucun creux détecté (lame non taillée, ou contour des entailles non visible).`;
  return { stepPx: step, lines, creux, stats, message };
}
