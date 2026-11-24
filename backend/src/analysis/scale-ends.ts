/**
 * Échelle posée comme un repère : l'utilisateur place la tête puis la pointe de la clé.
 * Chaque appui est accroché à l'extrémité réelle de la clé (point le plus avancé du métal dans
 * la direction tête → pointe, au voisinage de l'appui), c'est-à-dire sur la ligne de séparation entre
 * la texture du métal et celle du fond (moteur de texture appris sur la ligne cliquée). L'axe X va de la tête (0) à la pointe,
 * dans la direction choisie, collé au bord bas de la clé (côté opposé aux entailles).
 */
import { Point } from './analysis.types';
import { KeyFrame, Segmentation, keyFrame } from './segmentation';

export interface ScaleEnds extends KeyFrame {
  /** Extrémités accrochées (tête, pointe), en pixels de la photo originale, sur l'axe X. */
  head: Point;
  tip: Point;
  /** true si l'appui a été accroché au métal (sinon point saisi conservé). */
  snapped: [boolean, boolean];
  /** Moteur d'accroche : séparation de textures, ou détourage de la photo (repli). */
  engine?: 'texture' | 'detourage';
}

/**
 * @param metal masque métal (taille de travail) donné par le moteur de texture à partir de la ligne
 *   tête → pointe cliquée ; sans lui, le détourage de la photo est utilisé.
 */
export function scaleFromEnds(
  seg: Segmentation,
  headTap: Point,
  tipTap: Point,
  metal?: Uint8Array | null,
  /** 'butee' : le 1er appui est le cran de butée (épaulement qui limite l'entrée dans le cylindre). */
  start: 'tete' | 'butee' = 'tete',
): ScaleEnds | null {
  const base = keyFrame(seg);
  if (!base && !metal) return null;
  const dx = tipTap[0] - headTap[0];
  const dy = tipTap[1] - headTap[1];
  const len = Math.hypot(dx, dy);
  if (len < 10) return null;
  const ux = dx / len;
  const uy = dy / len;
  // Normale orientée comme celle de la clé : du bord bas (dos) vers les entailles.
  let nx = -uy;
  let ny = ux;
  if (base && nx * base.n[0] + ny * base.n[1] < 0) { nx = -nx; ny = -ny; }

  const { width: w, height: h, labels, scale } = seg;
  const radius = Math.max(15, len * 0.08);
  let sHead = 0, sTip = len;
  let headHit = false, tipHit = false;
  let bestHead = Infinity, bestTip = -Infinity;
  // Pixels de la clé (photo originale = travail / scale), en coordonnées (s, t) depuis l'appui « tête ».
  const pts: Array<[number, number]> = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (metal ? !metal[y * w + x] : labels[y * w + x] !== base!.componentId) continue;
      const px = x / scale - headTap[0];
      const py = y / scale - headTap[1];
      const s = px * ux + py * uy;
      const t = px * nx + py * ny;
      pts.push([s, t]);
      if (Math.hypot(px, py) <= radius && s < bestHead) { bestHead = s; headHit = true; }
      if (Math.hypot(x / scale - tipTap[0], y / scale - tipTap[1]) <= radius && s > bestTip) { bestTip = s; tipHit = true; }
    }
  }
  if (tipHit) sTip = bestTip;
  if (start === 'tete') {
    if (headHit) sHead = bestHead;
  } else {
    // Cran de butée : là où la clé s'élargit nettement (épaulement) en venant de la pointe, près de l'appui.
    const bin = 1 / scale;
    const s0 = -radius;
    const nb = Math.max(1, Math.ceil((sTip - s0) / bin) + 1);
    const lo = new Float64Array(nb).fill(Infinity), hi = new Float64Array(nb).fill(-Infinity);
    for (const [sv, tv] of pts) {
      if (sv < s0 || sv > sTip) continue;
      const k = Math.min(nb - 1, Math.floor((sv - s0) / bin));
      if (tv < lo[k]) lo[k] = tv;
      if (tv > hi[k]) hi[k] = tv;
    }
    const widthAt = (k: number) => (Number.isFinite(lo[k]) ? hi[k] - lo[k] : 0);
    // Largeur de la lame : médiane entre l'appui et la pointe (hors 15 % de chaque bout).
    const ws: number[] = [];
    for (let k = 0; k < nb; k++) {
      const sv = s0 + k * bin;
      if (sv > 0.15 * sTip && sv < 0.85 * sTip && widthAt(k) > 0) ws.push(widthAt(k));
    }
    ws.sort((a, b) => a - b);
    const blade = ws[ws.length >> 1] ?? 0;
    headHit = false;
    if (blade > 0) {
      const kStart = Math.min(nb - 1, Math.floor((radius - s0) / bin));
      for (let k = kStart; k >= 2; k--) {
        if (widthAt(k) > 1.25 * blade && widthAt(k - 1) > 1.25 * blade && widthAt(k - 2) > 1.25 * blade) {
          sHead = s0 + (k + 1) * bin;
          headHit = true;
          break;
        }
      }
    }
  }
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
    componentId: base?.componentId ?? 0,
    head: origin,
    tip: at(sTip, tMin),
    snapped: [headHit, tipHit],
  };
}

/**
 * Masque métal par la texture, appris sur la ligne tête → pointe cliquée (60 % central de la ligne,
 * ± 2 px) : composante connexe qui contient cette ligne. null si la texture ne sépare pas.
 */
export function metalAlongLine(
  cut: (seeds: number[]) => { mask: Uint8Array } | null,
  w: number,
  h: number,
  scale: number,
  headTap: Point,
  tipTap: Point,
): Uint8Array | null {
  const seeds: number[] = [];
  const seen = new Uint8Array(w * h);
  for (let t = 0.2; t <= 0.8; t += 0.002) {
    const cx = (headTap[0] + (tipTap[0] - headTap[0]) * t) * scale;
    const cy = (headTap[1] + (tipTap[1] - headTap[1]) * t) * scale;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const x = Math.round(cx + dx), y = Math.round(cy + dy);
      if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x]) continue;
      seen[y * w + x] = 1;
      seeds.push(y * w + x);
    }
  }
  const res = cut(seeds);
  if (!res) return null;
  // Composante (4-connexité) qui contient le plus de graines.
  const comp = new Int32Array(w * h);
  let best = 0, bestCount = 0, id = 0;
  for (const s0 of seeds) {
    if (!res.mask[s0] || comp[s0]) continue;
    id++;
    const q = [s0];
    comp[s0] = id;
    for (let k = 0; k < q.length; k++) {
      const i = q[k], x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1]) {
        if (j >= 0 && res.mask[j] && !comp[j]) { comp[j] = id; q.push(j); }
      }
    }
    const c = seeds.filter((i) => comp[i] === id).length;
    if (c > bestCount) { bestCount = c; best = id; }
  }
  if (!best || bestCount < seeds.length * 0.5) return null;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = comp[i] === best ? 1 : 0;
  return out;
}
