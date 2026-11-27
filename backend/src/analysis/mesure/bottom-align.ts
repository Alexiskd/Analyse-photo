/**
 * Outil 3 — alignement sur l'axe du bas de la clé (dos de la lame).
 *
 * Le bord bas de la clé (côté opposé aux dents) est échantillonné colonne par colonne le long de la lame, entre le
 * cran de butée et la pointe (bouts exclus : pointe effilée, épaulement), puis une droite y = a + b·x est ajustée par
 * moindres carrés robustes (deux passes, points à plus de 2,5 × l'écart médian retirés). La direction de cette droite,
 * orientée vers la pointe, donne la rotation d'affichage : lame horizontale, pointe à droite, dents en haut.
 * Précision : quelques centièmes de degré sur une lame nette, au lieu de l'axe principal de la silhouette.
 */
import type { Point } from '../analysis.types';
import type { KeyFrame, Segmentation } from './segmentation';

export interface BottomAlign {
  /** Direction du dos de la lame, unitaire, orientée vers la pointe (pixels de la photo originale). */
  u: Point;
  /** Perpendiculaire unitaire orientée vers les dents. */
  n: Point;
  /** Écart angulaire avec l'axe X du repère de la clé (degrés). */
  correctionDeg: number;
  /** Écart moyen des points du bord à la droite (px de la photo). */
  residuPx: number;
  /** Points du bord gardés pour l'ajustement. */
  points: number;
  /** Un point de la droite du dos (milieu de la portion ajustée), pixels de la photo. */
  point: Point;
  /** Points attendus (colonnes de la portion) : part gardée = points ÷ attendus. */
  attendus: number;
}

/**
 * Droite du bas de la clé. `fromX` / `toX` : portion de la lame (abscisses le long de l'axe X du repère, px de la
 * photo) ; par défaut de 40 % à 90 % de la longueur. null si trop peu de points.
 */
export function bottomAlign(seg: Segmentation, f: KeyFrame, fromX?: number, toX?: number): BottomAlign | null {
  const { width: w, height: h, labels, scale } = seg;
  const len = f.xMax - f.xMin;
  const x0 = fromX ?? f.xMin + 0.4 * len;
  const x1 = toX ?? f.xMin + 0.9 * len;
  if (!(x1 - x0 > 20)) return null;
  const [ox, oy] = f.origin, [ux, uy] = f.u, [nx, ny] = f.n;
  // Un échantillon par pixel de travail le long de X : bas de la clé = plus petit y (le long de n) de la colonne.
  const step = 1 / scale;
  const nb = Math.max(2, Math.ceil((x1 - x0) / step));
  const lo = new Float64Array(nb).fill(Infinity);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (labels[row + x] !== f.componentId) continue;
      const px = (x + 0.5) / scale - ox, py = (y + 0.5) / scale - oy;
      const xu = px * ux + py * uy;
      if (xu < x0 || xu >= x1) continue;
      const k = Math.floor((xu - x0) / step);
      const yn = px * nx + py * ny;
      if (yn < lo[k]) lo[k] = yn;
    }
  }
  let xs: number[] = [], ys: number[] = [];
  for (let k = 0; k < nb; k++) if (Number.isFinite(lo[k])) { xs.push(x0 + (k + 0.5) * step); ys.push(lo[k]); }
  if (xs.length < 10) return null;
  let a = 0, b = 0;
  for (let pass = 0; pass < 3; pass++) {
    const n = xs.length;
    const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
    let sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
    b = sxx > 0 ? sxy / sxx : 0;
    a = my - b * mx;
    if (pass === 2) break;
    // Points aberrants (entaille qui descend jusqu'au dos, reste d'ombre) retirés : > 2,5 × l'écart médian.
    const res = xs.map((x, i) => Math.abs(ys[i] - (a + b * x)));
    const med = [...res].sort((p, q) => p - q)[Math.floor(res.length / 2)] || 0;
    const lim = Math.max(0.75 * step, 2.5 * med);
    const keep = res.map((r) => r <= lim);
    const nx2 = xs.filter((_, i) => keep[i]), ny2 = ys.filter((_, i) => keep[i]);
    if (nx2.length < 10) break;
    xs = nx2;
    ys = ny2;
  }
  const resid = xs.reduce((s, x, i) => s + Math.abs(ys[i] - (a + b * x)), 0) / xs.length;
  // Avancer de 1 le long de X élève le bord de b le long de n : direction du dos = u + b·n.
  const dx = ux + b * nx, dy = uy + b * ny;
  const dl = Math.hypot(dx, dy) || 1;
  const u: Point = [dx / dl, dy / dl];
  // Perpendiculaire du côté des dents (même côté que n).
  let n: Point = [-u[1], u[0]];
  if (n[0] * nx + n[1] * ny < 0) n = [-n[0], -n[1]];
  const xm = (x0 + x1) / 2, ym = a + b * xm;
  const point: Point = [ox + xm * ux + ym * nx, oy + xm * uy + ym * ny];
  return { u, n, correctionDeg: Math.round((Math.atan(b) * 180) / Math.PI * 1000) / 1000, residuPx: Math.round(resid * 100) / 100, points: xs.length, point, attendus: nb };
}

/**
 * Rotation d'affichage (radians) et miroir pour : dos de la lame horizontal, pointe vers la DROITE de l'écran, dents
 * en HAUT. Écran = R(angle) · M · photo (M : miroir horizontal si flip), y de l'écran vers le bas.
 */
export function displayPlacement(u: Point, n: Point): { angle: number; flip: boolean } {
  const tryFlip = (flip: boolean) => {
    const ux = flip ? -u[0] : u[0];
    const angle = -Math.atan2(u[1], ux);
    // Dents : n une fois tourné doit pointer vers le haut (y écran < 0).
    const nx = flip ? -n[0] : n[0];
    const yUp = Math.sin(angle) * nx + Math.cos(angle) * n[1];
    return { angle, flip, ok: yUp < 0 };
  };
  const a = tryFlip(false);
  return a.ok ? { angle: a.angle, flip: false } : { angle: tryFlip(true).angle, flip: true };
}
