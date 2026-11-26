/**
 * Axes X,Y posés comme un repère : l'utilisateur place le cran de butée (ou la tête) puis la pointe de la clé.
 * Chaque appui est accroché à l'extrémité réelle de la clé (point le plus avancé du métal dans
 * la direction tête → pointe, au voisinage de l'appui), c'est-à-dire sur la ligne de séparation entre
 * la texture du métal et celle du fond (moteur de texture appris sur la ligne cliquée). L'axe X va du cran (0) à la pointe,
 * PARALLÈLE au bord bas de la lame (dos, côté opposé aux entailles), donc perpendiculaire à Y, et collé au bas de la tête.
 */
import { Point } from '../analysis.types';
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
  /** Direction de l'axe X imposée (usage interne : 2e passe, parallèle au bord bas) ; sinon celle des appuis. */
  dir?: Point,
): ScaleEnds | null {
  const base = keyFrame(seg);
  if (!base && !metal) return null;
  const dx = tipTap[0] - headTap[0];
  const dy = tipTap[1] - headTap[1];
  const len = Math.hypot(dx, dy);
  if (len < 10) return null;
  const ux = dir ? dir[0] : dx / len;
  const uy = dir ? dir[1] : dy / len;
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

  // Bord bas (dos de la lame) : droite ajustée sur le Y minimal de la clé, colonne par colonne, entre le cran (ou la
  // tête) et la pointe. L'axe X est rendu PARALLÈLE à ce bord, quelle que soit la direction des deux appuis.
  const bottom = fitBottomEdge(pts, sHead, sTip, 1 / seg.scale);
  const a = bottom?.a ?? 0, b = bottom?.b ?? 0;
  // Appuis de travers (> 0,05°) : 2e passe dans la direction du bord bas, pour que le cran de butée et la
  // pointe soient cherchés le long de la lame elle-même.
  if (!dir && bottom && Math.abs(b) > 1e-3) {
    const k0 = Math.hypot(1, b);
    const again = scaleFromEnds(seg, headTap, tipTap, metal, start, [(ux + b * nx) / k0, (uy + b * ny) / k0]);
    if (again) return again;
  }
  const k = Math.hypot(1, b);
  // Nouveaux axes : u' le long du bord bas, n' perpendiculaire (toujours vers les entailles).
  const u2: Point = [(ux + b * nx) / k, (uy + b * ny) / k];
  const n2: Point = [(nx - b * ux) / k, (ny - b * uy) / k];
  // Coordonnées dans le nouveau repère (origine : appui « tête »).
  const sOf = (sv: number, tv: number) => (sv + b * tv) / k;
  const tOf = (sv: number, tv: number) => (tv - b * sv) / k;
  // Extrémités ramenées sur le bord bas ; le bord bas est à t' = a / k dans le nouveau repère.
  const s0 = sOf(sHead, a + b * sHead), s1 = sOf(sTip, a + b * sTip);
  let tLine = a / k;
  let tTop = -Infinity;
  for (const [sv, tv] of pts) {
    const s2 = sOf(sv, tv);
    if (s2 < s0 || s2 > s1) continue;
    const t2 = tOf(sv, tv);
    if (t2 > tTop) tTop = t2;
  }
  if (!bottom) {
    // Pas de bord exploitable : Y minimal de la clé, comme avant.
    tLine = Infinity;
    for (const [sv, tv] of pts) if (sv >= sHead && sv <= sTip && tv < tLine) tLine = tv;
    if (!Number.isFinite(tLine)) tLine = 0;
  }
  if (!Number.isFinite(tTop)) tTop = tLine;
  // Axe X collé au BAS DE LA TÊTE (point le plus bas de la tête, côté opposé aux entailles), toujours
  // parallèle au bord bas de la lame donc perpendiculaire à Y. Minimum robuste : 3e plus basse colonne
  // (un pixel isolé, reste d'ombre ou de fond, ne déplace pas l'axe).
  const headBottom = headBottomT(pts, sOf, tOf, start === 'butee' ? s0 : s0 + 0.25 * (s1 - s0), 1 / seg.scale);
  if (headBottom !== null) tLine = headBottom;

  const at = (sv: number, tv: number): Point => [headTap[0] + sv * u2[0] + tv * n2[0], headTap[1] + sv * u2[1] + tv * n2[1]];
  const origin = at(s0, tLine);
  const L = s1 - s0;
  return {
    origin,
    u: u2,
    n: n2,
    xMin: 0,
    xMax: L,
    yMin: 0,
    yMax: tTop - tLine,
    lengthPx: L,
    componentId: base?.componentId ?? 0,
    head: origin,
    tip: at(s1, tLine),
    snapped: [headHit, tipHit],
  };
}

/** Bas de la tête (t' minimal robuste sur les colonnes côté tête, s' < sLimit), ou null sans tête visible. */
export function headBottomT(
  pts: Array<[number, number]>,
  sOf: (s: number, t: number) => number,
  tOf: (s: number, t: number) => number,
  sLimit: number,
  bin = 1,
): number | null {
  const cols = new Map<number, number>();
  for (const [sv, tv] of pts) {
    const s2 = sOf(sv, tv);
    if (s2 >= sLimit) continue;
    const k = Math.floor(s2 / bin);
    const t2 = tOf(sv, tv);
    const prev = cols.get(k);
    if (prev === undefined || t2 < prev) cols.set(k, t2);
  }
  if (cols.size < 5) return null;
  const mins = [...cols.values()].sort((a, b) => a - b);
  return mins[Math.min(2, mins.length - 1)];
}

/**
 * Droite du bord bas de la lame, t = a + b·s, dans le repère des appuis : Y minimal de la clé par colonne de 1 px
 * (s en pixels de la photo), entre 10 % et 85 % de la longueur (on évite l'épaulement et le biseau de la pointe),
 * puis moindres carrés avec rejet itératif des colonnes trop éloignées (bavures, ombre résiduelle).
 * null si moins de 8 colonnes exploitables.
 */
export function fitBottomEdge(pts: Array<[number, number]>, sHead: number, sTip: number, bin = 1): { a: number; b: number } | null {
  const L = sTip - sHead;
  const lo = sHead + 0.1 * L, hi = sTip - 0.15 * L;
  const nb = Math.max(1, Math.ceil((hi - lo) / bin));
  const tMin = new Float64Array(nb).fill(Infinity);
  for (const [sv, tv] of pts) {
    if (sv < lo || sv >= hi) continue;
    const i = Math.min(nb - 1, Math.floor((sv - lo) / bin));
    if (tv < tMin[i]) tMin[i] = tv;
  }
  let S: Array<[number, number]> = [];
  for (let i = 0; i < nb; i++) if (Number.isFinite(tMin[i])) S.push([lo + (i + 0.5) * bin, tMin[i]]);
  if (S.length < 8) return null;
  let a = 0, b = 0;
  for (let it = 0; it < 4; it++) {
    const n = S.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const [x, y] of S) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-9) return null;
    b = (n * sxy - sx * sy) / den;
    a = (sy - b * sx) / n;
    const r = S.map(([x, y]) => Math.abs(y - (a + b * x)));
    const med = [...r].sort((p, q) => p - q)[r.length >> 1];
    const lim = Math.max(1.5 * bin, 3 * med);
    const kept = S.filter((_, j) => r[j] <= lim);
    if (kept.length === S.length || kept.length < 8) break;
    S = kept;
  }
  return { a, b };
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
