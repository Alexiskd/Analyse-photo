/**
 * Repère X,Y de la clé : posé du cran de butée (B) jusqu'à la pointe (P), axe X calé sur le dos de la lame
 * (bas de la clé), Y vers les entailles. Proposition automatique, puis recalage sur le dos après chaque
 * déplacement des poignées.
 */
import { fieldAt, inside } from './segment.ts';
import type { Frame, Mask, Point } from './types.ts';

const norm = (v: Point): Point => {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
};
export const at = (f: Pick<Frame, 'origin' | 'u' | 'n'>, s: number, t: number): Point => [
  f.origin[0] + s * f.u[0] + t * f.n[0],
  f.origin[1] + s * f.u[1] + t * f.n[1],
];
/** Coordonnées (s, t) d'un point de la photo dans le repère. */
export function toFrame(f: Pick<Frame, 'origin' | 'u' | 'n'>, p: Point): Point {
  const dx = p[0] - f.origin[0], dy = p[1] - f.origin[1];
  return [dx * f.u[0] + dy * f.u[1], dx * f.n[0] + dy * f.n[1]];
}

/**
 * Bord de la clé rencontré en marchant le long de n depuis t0 vers t1 (entrée dans la clé si t0 < t1 part du fond),
 * affiné sous-pixel sur le champ. null si aucune transition.
 */
function edgeEntering(m: Mask, f: Pick<Frame, 'origin' | 'u' | 'n'>, s: number, t0: number, t1: number): number | null {
  const dir = t1 > t0 ? 1 : -1;
  for (let t = t0; dir > 0 ? t <= t1 : t >= t1; t += 0.5 * dir) {
    const [x, y] = at(f, s, t);
    if (inside(m, x, y)) return refine(m, f, s, t - 0.25 * dir);
  }
  return null;
}

/** Croisement du champ avec son niveau le plus proche de t (±3 px), interpolé linéairement. */
export function refine(m: Mask, f: Pick<Frame, 'origin' | 'u' | 'n'>, s: number, t: number): number {
  let best = t, bestD = Infinity;
  let prevT = t - 3;
  let prevV = fieldAt(m, ...at(f, s, prevT));
  for (let k = 1; k <= 60; k++) {
    const tt = t - 3 + k * 0.1;
    const v = fieldAt(m, ...at(f, s, tt));
    if (Number.isFinite(v) && Number.isFinite(prevV) && (prevV - m.level) * (v - m.level) <= 0 && prevV !== v) {
      const c = prevT + ((m.level - prevV) / (v - prevV)) * (tt - prevT);
      if (Math.abs(c - t) < bestD) { bestD = Math.abs(c - t); best = c; }
    }
    prevT = tt;
    prevV = v;
  }
  return best;
}

/** Droite t = a·s + b par moindres carrés, deux passes (rejet des écarts > 2,5 × écart médian). */
export function robustLine(pts: Point[]): [number, number] | null {
  const fit = (p: Point[]): [number, number] | null => {
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const [x, y] of p) { n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
    const den = n * sxx - sx * sx;
    if (n < 3 || !den) return null;
    const a = (n * sxy - sx * sy) / den;
    return [a, (sy - a * sx) / n];
  };
  let line = fit(pts);
  for (let pass = 0; pass < 2 && line; pass++) {
    const [a, b] = line;
    const res = pts.map(([x, y]) => Math.abs(y - (a * x + b)));
    const med = [...res].sort((p, q) => p - q)[res.length >> 1];
    const kept = pts.filter((_, i) => res[i] <= Math.max(0.75, 2.5 * med));
    line = fit(kept) ?? line;
  }
  return line;
}

/**
 * Repère à partir des poignées B (butée) et P (pointe). Avec `snap`, X est recalé sur le dos de la lame
 * entre B et P (droite ajustée sur le bord bas), et l'origine est la projection de B sur ce dos.
 */
export function frameFromHandles(m: Mask, B: Point, P: Point, snap = true): Frame | null {
  const len0 = Math.hypot(P[0] - B[0], P[1] - B[1]);
  if (len0 < 10) return null;
  const u = norm([P[0] - B[0], P[1] - B[1]]);
  let n: Point = [u[1], -u[0]];
  // Y vers la clé : côté où il y a le plus de matière le long du segment.
  let pos = 0, neg = 0;
  for (let k = 1; k <= 20; k++) {
    const s = (len0 * k) / 21;
    for (const t of [len0 * 0.02, len0 * 0.05]) {
      if (inside(m, B[0] + s * u[0] + t * n[0], B[1] + s * u[1] + t * n[1])) pos++;
      if (inside(m, B[0] + s * u[0] - t * n[0], B[1] + s * u[1] - t * n[1])) neg++;
    }
  }
  if (neg > pos) n = [-n[0], -n[1]];
  const f0 = { origin: B, u, n };
  if (!snap) return { origin: B, u, n, length: len0 };

  const pts: Point[] = [];
  for (let k = 0; k <= 120; k++) {
    const s = len0 * (0.03 + (0.9 * k) / 120);
    const t = edgeEntering(m, f0, s, -len0 * 0.12, len0 * 0.25);
    if (t !== null) pts.push([s, t]);
  }
  const line = robustLine(pts);
  if (!line) return { origin: B, u, n, length: len0 };
  const [a, b] = line;
  const u2 = norm([u[0] + a * n[0], u[1] + a * n[1]]);
  const side = u[0] * n[1] - u[1] * n[0]; // garde l'orientation de n par rapport à u
  const n2: Point = side > 0 ? [-u2[1], u2[0]] : [u2[1], -u2[0]];
  const origin: Point = [B[0] + b * n[0], B[1] + b * n[1]];
  const length = (P[0] - origin[0]) * u2[0] + (P[1] - origin[1]) * u2[1];
  return { origin, u: u2, n: n2, length };
}

/**
 * Poignées proposées automatiquement : axe principal de la clé, tête = extrémité la plus large,
 * dents vers le nord ; butée = fin de l'épaulement (la largeur retombe à celle de la lame), pointe = bout de la clé.
 */
export function autoHandles(m: Mask): { B: Point; P: Point } | null {
  const { width: w, height: h, data } = m;
  const stride = Math.max(1, Math.floor(Math.sqrt((w * h) / 200000)));
  let n = 0, mx = 0, my = 0;
  for (let y = 0; y < h; y += stride) for (let x = 0; x < w; x += stride) if (data[y * w + x]) { n++; mx += x; my += y; }
  if (n < 50) return null;
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let y = 0; y < h; y += stride) for (let x = 0; x < w; x += stride) if (data[y * w + x]) {
    const dx = x - mx, dy = y - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let u: Point = [Math.cos(ang), Math.sin(ang)];
  // Projections et largeur par tranche le long de X.
  const project = (uu: Point) => {
    const nn: Point = [uu[1], -uu[0]];
    let sMin = Infinity, sMax = -Infinity;
    const pts: Point[] = [];
    for (let y = 0; y < h; y += stride) for (let x = 0; x < w; x += stride) if (data[y * w + x]) {
      const s = (x - mx) * uu[0] + (y - my) * uu[1];
      const t = (x - mx) * nn[0] + (y - my) * nn[1];
      pts.push([s, t]);
      if (s < sMin) sMin = s;
      if (s > sMax) sMax = s;
    }
    const bins = 200;
    const lo = new Float64Array(bins).fill(Infinity), hi = new Float64Array(bins).fill(-Infinity);
    for (const [s, t] of pts) {
      const b = Math.min(bins - 1, Math.floor(((s - sMin) / (sMax - sMin || 1)) * bins));
      if (t < lo[b]) lo[b] = t;
      if (t > hi[b]) hi[b] = t;
    }
    return { nn, sMin, sMax, lo, hi, bins };
  };
  let pr = project(u);
  const widthAt = (b: number) => (Number.isFinite(pr.lo[b]) ? pr.hi[b] - pr.lo[b] : 0);
  const mean = (a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += widthAt(i); return s / (b - a); };
  if (mean(0, 50) < mean(150, 200)) { u = [-u[0], -u[1]]; pr = project(u); }
  // Dents vers le nord : n = côté des entailles. Le dos est le bord opposé (t minimal si n pointe au nord).
  let nn = pr.nn;
  const north = Math.abs(nn[1]) > 0.3 ? nn[1] < 0 : nn[0] > 0;
  if (!north) nn = [-nn[0], -nn[1]];
  const flip = nn[0] !== pr.nn[0] || nn[1] !== pr.nn[1];
  const lo = (b: number) => (flip ? -pr.hi[b] : pr.lo[b]);
  const blade: number[] = [];
  for (let b = 110; b < 180; b++) if (Number.isFinite(pr.lo[b])) blade.push(widthAt(b));
  blade.sort((a, b) => a - b);
  const nominal = blade[blade.length >> 1] || 1;
  // Épaulement : depuis la pointe, première tranche nettement plus large que la lame.
  let shoulder = 0;
  for (let b = 180; b >= 0; b--) if (widthAt(b) > nominal * 1.35) { shoulder = b + 1; break; }
  const dos: number[] = [];
  for (let b = Math.max(shoulder, 100); b < 185; b++) if (Number.isFinite(pr.lo[b])) dos.push(lo(b));
  dos.sort((a, b) => a - b);
  const tDos = dos[dos.length >> 1] ?? 0;
  const binS = (b: number) => pr.sMin + ((b + 0.5) / pr.bins) * (pr.sMax - pr.sMin);
  const pt = (s: number): Point => [mx + s * u[0] + tDos * nn[0], my + s * u[1] + tDos * nn[1]];
  return { B: pt(binS(shoulder)), P: pt(pr.sMax) };
}
