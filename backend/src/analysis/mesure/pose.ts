/**
 * Position de la caméra par rapport à la clé (sans pièce de référence).
 * Le rectangle de la lame (dos rectiligne, ligne des sommets des dents, épaulement, pointe) et ses
 * cotes en mm donnent une homographie plan de la clé → photo, décomposée avec une focale estimée.
 * Repère de la clé (mm) : origine à l'épaulement sur le dos de la lame, X vers la pointe,
 * Y vers les entailles, Z vers la caméra (hors du plan).
 */
import { Point } from '../analysis.types';
import { Segmentation, keyFrame } from './segmentation';

export type Mat3 = [number, number, number, number, number, number, number, number, number];

export interface Pose {
  /** Homographie (ligne par ligne) : mm du plan de la clé → pixels de la photo. */
  homography: Mat3;
  /** Focale (px) et point principal supposés. */
  intrinsics: { f: number; cx: number; cy: number; width: number; height: number; focal35: number };
  /** Rotation (ligne par ligne) clé → caméra et translation (mm), convention caméra x droite, y bas, z avant. */
  rotation: Mat3;
  translation: [number, number, number];
  /** Position de la caméra dans le repère de la clé (mm). */
  cameraPosition: [number, number, number];
  /** Angle entre l'axe optique et la perpendiculaire à la clé (0° = photo prise à la verticale). */
  tiltDeg: number;
  distanceMm: number;
  /** Rectangle de la lame utilisé : coins image (px) et cotes (mm). */
  corners: { image: [Point, Point, Point, Point]; model: [Point, Point, Point, Point] };
  /** Erreur moyenne de reprojection des coins (px). */
  reprojErrorPx: number;
  /**
   * true si la clé est vue « en miroir » (autre face : repère X,Y indirect sur la photo). La rotation et
   * la translation correspondent alors au repère (X, −Y, Z) ; l'homographie, elle, prend toujours (X, Y).
   */
  mirrored: boolean;
}

// ---------------------------------------------------------------------------
// Algèbre

function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-12) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/** Homographie exacte à partir de 4 correspondances src → dst. */
export function homography4(src: Point[], dst: Point[]): Mat3 | null {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solve(a, b);
  return h ? ([...h, 1] as Mat3) : null;
}

export function invertH(h: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, i, j] = h;
  const A = e * j - f * i, B = -(d * j - f * g), C = d * i - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) return null;
  const inv = [A, -(b * j - c * i), b * f - c * e, B, a * j - c * g, -(a * f - c * d), C, -(a * i - b * g), a * e - b * d].map((v) => v / det);
  return inv as Mat3;
}

export function applyH(h: Mat3, [x, y]: Point): Point {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
}

const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: number[]) => Math.hypot(a[0], a[1], a[2]);
const scale3 = (a: number[], k: number) => a.map((v) => v * k);

/**
 * Décomposition H = K [r1 r2 t] (plan Z = 0). Rotation ré-orthonormalisée.
 * Renvoie null si la caméra est derrière le plan ou si H est dégénérée.
 */
export function decompose(h: Mat3, f: number, cx: number, cy: number) {
  // B = K⁻¹ H
  const col = (j: number) => [(h[j] - cx * h[6 + j]) / f, (h[3 + j] - cy * h[6 + j]) / f, h[6 + j]];
  let b1 = col(0);
  let b2 = col(1);
  let b3 = col(2);
  const lambda = 2 / (norm(b1) + norm(b2));
  if (!Number.isFinite(lambda)) return null;
  if (b3[2] * lambda < 0) {
    b1 = scale3(b1, -1);
    b2 = scale3(b2, -1);
    b3 = scale3(b3, -1);
  }
  let r1 = scale3(b1, lambda);
  let r2 = scale3(b2, lambda);
  const t = scale3(b3, lambda);
  // Orthonormalisation (Gram-Schmidt) de (r1, r2), puis r3 = r1 × r2.
  r1 = scale3(r1, 1 / norm(r1));
  const d12 = dot(r1, r2);
  r2 = [r2[0] - d12 * r1[0], r2[1] - d12 * r1[1], r2[2] - d12 * r1[2]];
  r2 = scale3(r2, 1 / norm(r2));
  const r3 = cross(r1, r2);
  const rotation: Mat3 = [r1[0], r2[0], r3[0], r1[1], r2[1], r3[1], r1[2], r2[2], r3[2]];
  // Centre de la caméra dans le repère de la clé : C = −Rᵀ t.
  const rt = (v: number[]) => [rotation[0] * v[0] + rotation[3] * v[1] + rotation[6] * v[2], rotation[1] * v[0] + rotation[4] * v[1] + rotation[7] * v[2], rotation[2] * v[0] + rotation[5] * v[1] + rotation[8] * v[2]];
  const cam = scale3(rt(t), -1);
  if (cam[2] <= 0) return null;
  const axis = rt([0, 0, 1]); // axe optique dans le repère de la clé
  const tiltDeg = (Math.acos(Math.min(1, Math.abs(axis[2]))) * 180) / Math.PI;
  return { rotation, translation: t as [number, number, number], cameraPosition: cam as [number, number, number], tiltDeg, distanceMm: norm(cam) };
}

// ---------------------------------------------------------------------------
// Rectangle de la lame sur la photo

/** Enveloppe convexe supérieure (t maximal) de points triés par s. */
function upperHull(pts: Array<[number, number]>): Array<[number, number]> {
  const hull: Array<[number, number]> = [];
  for (const p of pts) {
    while (hull.length >= 2) {
      const [a, b] = [hull[hull.length - 2], hull[hull.length - 1]];
      if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0) hull.pop();
      else break;
    }
    hull.push(p);
  }
  return hull;
}

/**
 * Coins du rectangle de la lame (px photo), dans l'ordre : épaulement-dos, pointe-dos, pointe-haut,
 * épaulement-haut. Le haut est la droite des sommets des dents (bord d'origine de la lame).
 */
export function bladeCorners(seg: Segmentation): { corners: [Point, Point, Point, Point]; lengthPx: number; widthPx: number } | null {
  const frame = keyFrame(seg);
  if (!frame) return null;
  const { width: w, labels, scale } = seg;
  const id = frame.componentId;
  const o: Point = [frame.origin[0] * scale, frame.origin[1] * scale];
  const [ux, uy] = frame.u;
  const [nx, ny] = frame.n;
  const L = frame.xMax * scale; // épaulement → pointe, en px de travail
  const top = new Map<number, number>();
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== id) continue;
    const x = i % w;
    const y = (i - x) / w;
    const s = (x - o[0]) * ux + (y - o[1]) * uy;
    if (s < 0 || s > L) continue;
    const t = (x - o[0]) * nx + (y - o[1]) * ny;
    const k = Math.round(s);
    if (t > (top.get(k) ?? -Infinity)) top.set(k, t);
  }
  const env = [...top.entries()].filter(([s]) => s >= L * 0.03 && s <= L * 0.92).sort((a, b) => a[0] - b[0]) as Array<[number, number]>;
  if (env.length < 10) return null;
  // Segment de l'enveloppe supérieure le plus long, presque parallèle au dos (la perspective ne fait
  // converger les deux bords que de quelques degrés) = droite des sommets des dents.
  const hull = upperHull(env);
  const MAX_SLOPE = 0.09; // ≈ 5°
  let best: [[number, number], [number, number]] | null = null;
  for (let i = 0; i + 1 < hull.length; i++) {
    const [p, q] = [hull[i], hull[i + 1]];
    if (Math.abs((q[1] - p[1]) / (q[0] - p[0])) > MAX_SLOPE) continue;
    if (!best || q[0] - p[0] > best[1][0] - best[0][0]) best = [p, q];
  }
  let topAt: (s: number) => number;
  if (best && best[1][0] - best[0][0] >= L * 0.15) {
    const [p, q] = best;
    const slope = (q[1] - p[1]) / (q[0] - p[0]);
    topAt = (s: number) => p[1] + slope * (s - p[0]);
  } else {
    // Pas de segment net : droite parallèle au dos, au niveau des sommets (90e centile de l'enveloppe).
    const ts = env.map(([, t]) => t).sort((x, y) => x - y);
    const level = ts[Math.floor(ts.length * 0.9)];
    topAt = () => level;
  }
  if (topAt(0) <= 1 || topAt(L) <= 1) return null;
  const P = (s: number, t: number): Point => [(o[0] + s * ux + t * nx) / scale, (o[1] + s * uy + t * ny) / scale];
  return {
    corners: [P(0, 0), P(L, 0), P(L, topAt(L)), P(0, topAt(0))],
    lengthPx: L / scale,
    widthPx: (topAt(0) + topAt(L)) / 2 / scale,
  };
}

/** Focale en pixels pour une focale « équivalent 24×36 » (26 mm ≈ module principal d'un smartphone). */
export const focalPx = (width: number, height: number, focal35 = 26) => (focal35 / 36) * Math.max(width, height);

export function estimatePose(
  seg: Segmentation,
  width: number,
  height: number,
  dims: { bladeLengthMm?: number; bladeWidthMm?: number; mmPerPx?: number },
  focal35 = Number(process.env.FOCAL_35MM ?? 26),
): Pose | null {
  const blade = bladeCorners(seg);
  if (!blade) return null;
  const L = dims.bladeLengthMm ?? (dims.mmPerPx ? blade.lengthPx * dims.mmPerPx : undefined);
  const W = dims.bladeWidthMm ?? (dims.mmPerPx ? blade.widthPx * dims.mmPerPx : L ? (blade.widthPx / blade.lengthPx) * L : undefined);
  if (!L || !W) return null;
  const model: [Point, Point, Point, Point] = [[0, 0], [L, 0], [L, W], [0, W]];
  // Orientation du repère sur la photo (y vers le bas) : produit vectoriel X × Y > 0 = vue en miroir.
  const [o, a, , c] = blade.corners;
  const mirrored = (a[0] - o[0]) * (c[1] - o[1]) - (a[1] - o[1]) * (c[0] - o[0]) > 0;
  const sy = mirrored ? -1 : 1;
  const hd = homography4(model.map(([x, y]) => [x, sy * y] as Point), blade.corners);
  if (!hd) return null;
  // Homographie exprimée en (X, Y) « vers les entailles » : colonne Y multipliée par le signe.
  const h: Mat3 = [hd[0], sy * hd[1], hd[2], hd[3], sy * hd[4], hd[5], hd[6], sy * hd[7], hd[8]];
  const f = focalPx(width, height, focal35);
  const cx = width / 2;
  const cy = height / 2;
  const d = decompose(hd, f, cx, cy);
  if (!d) return null;
  const err = model.reduce((acc, m, i) => {
    const p = applyH(h, m);
    return acc + Math.hypot(p[0] - blade.corners[i][0], p[1] - blade.corners[i][1]);
  }, 0) / 4;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return {
    homography: h,
    intrinsics: { f, cx, cy, width, height, focal35 },
    ...d,
    tiltDeg: Math.round(d.tiltDeg * 10) / 10,
    distanceMm: Math.round(d.distanceMm),
    corners: { image: blade.corners.map(([x, y]) => [r(x), r(y)]) as [Point, Point, Point, Point], model },
    reprojErrorPx: r(err),
    mirrored,
  };
}
