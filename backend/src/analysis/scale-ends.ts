/**
 * Échelle posée comme un repère : l'utilisateur place la tête puis la pointe de la clé.
 * Chaque appui est accroché à l'extrémité réelle de la clé (point le plus avancé du détourage dans
 * la direction tête → pointe, au voisinage de l'appui). L'axe X va de la tête (0) à la pointe,
 * dans la direction choisie, collé au bord bas de la clé (côté opposé aux entailles).
 */
import { Point } from './analysis.types';
import { KeyFrame, Segmentation, keyFrame } from './segmentation';

export interface ScaleEnds extends KeyFrame {
  /** Extrémités accrochées (tête, pointe), en pixels de la photo originale, sur l'axe X. */
  head: Point;
  tip: Point;
  /** true si l'appui a été accroché au détourage (sinon point saisi conservé). */
  snapped: [boolean, boolean];
}

export function scaleFromEnds(seg: Segmentation, headTap: Point, tipTap: Point): ScaleEnds | null {
  const base = keyFrame(seg);
  if (!base) return null;
  const dx = tipTap[0] - headTap[0];
  const dy = tipTap[1] - headTap[1];
  const len = Math.hypot(dx, dy);
  if (len < 10) return null;
  const ux = dx / len;
  const uy = dy / len;
  // Normale orientée comme celle de la clé : du bord bas (dos) vers les entailles.
  let nx = -uy;
  let ny = ux;
  if (nx * base.n[0] + ny * base.n[1] < 0) { nx = -nx; ny = -ny; }

  const { width: w, height: h, labels, scale } = seg;
  const radius = Math.max(15, len * 0.08);
  let sHead = 0, sTip = len;
  let headHit = false, tipHit = false;
  let bestHead = Infinity, bestTip = -Infinity;
  // Pixels de la clé (photo originale = travail / scale), en coordonnées (s, t) depuis l'appui « tête ».
  const pts: Array<[number, number]> = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== base.componentId) continue;
      const px = x / scale - headTap[0];
      const py = y / scale - headTap[1];
      const s = px * ux + py * uy;
      const t = px * nx + py * ny;
      pts.push([s, t]);
      if (Math.hypot(px, py) <= radius && s < bestHead) { bestHead = s; headHit = true; }
      if (Math.hypot(x / scale - tipTap[0], y / scale - tipTap[1]) <= radius && s > bestTip) { bestTip = s; tipHit = true; }
    }
  }
  if (headHit) sHead = bestHead;
  if (tipHit) sTip = bestTip;
  if (sTip - sHead < 10) return null;

  // Bord bas : Y minimal de la clé entre la tête et la pointe ; haut : Y maximal.
  let tMin = Infinity, tMax = -Infinity;
  for (const [s, t] of pts) {
    if (s < sHead || s > sTip) continue;
    if (t < tMin) tMin = t;
    if (t > tMax) tMax = t;
  }
  if (!Number.isFinite(tMin)) { tMin = 0; tMax = 0; }

  const at = (s: number, t: number): Point => [headTap[0] + s * ux + t * nx, headTap[1] + s * uy + t * ny];
  const origin = at(sHead, tMin);
  const L = sTip - sHead;
  return {
    origin,
    u: [ux, uy],
    n: [nx, ny],
    xMin: 0,
    xMax: L,
    yMin: 0,
    yMax: tMax - tMin,
    lengthPx: L,
    componentId: base.componentId,
    head: origin,
    tip: at(sTip, tMin),
    snapped: [headHit, tipHit],
  };
}
