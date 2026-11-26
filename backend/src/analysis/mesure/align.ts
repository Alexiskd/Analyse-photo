/**
 * Alignement de la clé : rotation (angle libre) pour que les DENTS (entailles) pointent toujours vers le
 * NORD de l'écran (haut), lame horizontale, puis recadrage autour de la clé (marge 20 % de sa longueur).
 * Rotation pure (pas de miroir) : le recto reste un recto et le texte gravé reste lisible ; la tête se
 * retrouve donc à l'ouest ou à l'est selon la face photographiée. Rééchantillonnage bilinéaire ; hors
 * photo, couleur médiane du bord de la photo (le fond).
 */
import { KeyFrame } from './segmentation';
import { Point } from '../analysis.types';

export interface AlignResult {
  rgb: Uint8Array;
  width: number;
  height: number;
  /** Rotation appliquée (degrés, sens trigonométrique de l'image d'origine vers l'image alignée). */
  angleDeg: number;
  /** Image alignée (X, Y) → photo d'origine (x, y). */
  toSource: (X: number, Y: number) => Point;
  alpha?: Uint8Array;
}

/** Couleur médiane du bord de la photo (le fond). */
function borderColor(rgb: Uint8Array, w: number, h: number): [number, number, number] {
  const c: number[][] = [[], [], []];
  const take = (x: number, y: number) => { const i = (y * w + x) * 3; for (let k = 0; k < 3; k++) c[k].push(rgb[i + k]); };
  for (let x = 0; x < w; x += 4) { take(x, 0); take(x, h - 1); }
  for (let y = 0; y < h; y += 4) { take(0, y); take(w - 1, y); }
  return c.map((v) => v.sort((a, b) => a - b)[v.length >> 1]) as [number, number, number];
}

export function alignKey(rgb: Uint8Array, width: number, height: number, frame: KeyFrame, alpha?: Uint8Array, marginRatio = 0.2): AlignResult {
  // Axe Y de l'image alignée (vers le bas, le sud) : l'opposé de n, pour que les dents (sens de n) pointent au nord.
  const ey: Point = [-frame.n[0], -frame.n[1]];
  // Axe X de l'image alignée : ey tourné de -90° (rotation pure, sans miroir) ; vaut +u ou -u.
  const ex: Point = [ey[1], -ey[0]];
  const [o0, o1] = frame.origin;
  // Coordonnées (s, t) dans l'image alignée d'un point du repère de la clé (a le long de u, b le long de n).
  const us = frame.u[0] * ex[0] + frame.u[1] * ex[1], ns = frame.n[0] * ex[0] + frame.n[1] * ex[1];
  const ut = frame.u[0] * ey[0] + frame.u[1] * ey[1], nt = frame.n[0] * ey[0] + frame.n[1] * ey[1];
  const corners = [[frame.xMin, frame.yMin], [frame.xMax, frame.yMin], [frame.xMin, frame.yMax], [frame.xMax, frame.yMax]];
  const ss = corners.map(([a, b]) => a * us + b * ns), ts = corners.map(([a, b]) => a * ut + b * nt);
  const m = Math.max(20, frame.lengthPx * marginRatio);
  const s0 = Math.min(...ss) - m, s1 = Math.max(...ss) + m;
  const t0 = Math.min(...ts) - m, t1 = Math.max(...ts) + m;
  const W = Math.max(1, Math.round(s1 - s0));
  const H = Math.max(1, Math.round(t1 - t0));
  const toSource = (X: number, Y: number): Point => {
    const s = X + s0, t = Y + t0;
    return [o0 + s * ex[0] + t * ey[0], o1 + s * ex[1] + t * ey[1]];
  };
  const bg = borderColor(rgb, width, height);
  const out = new Uint8Array(W * H * 3);
  const outA = alpha ? new Uint8Array(W * H) : undefined;
  for (let Y = 0; Y < H; Y++) {
    for (let X = 0; X < W; X++) {
      const [x, y] = toSource(X + 0.5, Y + 0.5);
      const xs = x - 0.5, ys = y - 0.5;
      const x0 = Math.floor(xs), y0 = Math.floor(ys);
      const o = (Y * W + X) * 3;
      if (x0 < 0 || y0 < 0 || x0 + 1 >= width || y0 + 1 >= height) {
        out[o] = bg[0]; out[o + 1] = bg[1]; out[o + 2] = bg[2];
        continue;
      }
      const fx = xs - x0, fy = ys - y0;
      const i00 = (y0 * width + x0) * 3, i10 = i00 + 3, i01 = i00 + width * 3, i11 = i01 + 3;
      for (let k = 0; k < 3; k++) {
        out[o + k] = Math.round((rgb[i00 + k] * (1 - fx) + rgb[i10 + k] * fx) * (1 - fy) + (rgb[i01 + k] * (1 - fx) + rgb[i11 + k] * fx) * fy);
      }
      if (alpha && outA) outA[Y * W + X] = alpha[Math.round(y0 + fy) * width + Math.round(x0 + fx)];
    }
  }
  return { rgb: out, width: W, height: H, angleDeg: Math.round((-Math.atan2(ex[1], ex[0]) * 180) / Math.PI * 10) / 10, toSource, alpha: outA };
}
