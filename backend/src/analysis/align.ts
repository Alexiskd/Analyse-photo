/**
 * Alignement de la clé : rotation (angle libre) pour mettre la TÊTE à l'OUEST (gauche) et la POINTE
 * à l'EST (droite), lame horizontale, puis recadrage autour de la clé (marge 20 % de sa longueur).
 * Rotation pure (pas de miroir) : le recto reste un recto. Rééchantillonnage bilinéaire ; hors photo,
 * couleur médiane du bord de la photo (le fond).
 */
import { KeyFrame } from './segmentation';
import { Point } from './analysis.types';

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
  const [ux, uy] = frame.u;
  // Perpendiculaire « image » de u (rotation de +90°) : après rotation, u → (1, 0) et p → (0, 1).
  const px = -uy, py = ux;
  const np = frame.n[0] * px + frame.n[1] * py; // ±1 : n vu le long de p
  const [o0, o1] = frame.origin;
  const m = Math.max(20, frame.lengthPx * marginRatio);
  const s0 = frame.xMin - m, s1 = frame.xMax + m;
  const tA = frame.yMin * np, tB = frame.yMax * np;
  const t0 = Math.min(tA, tB) - m, t1 = Math.max(tA, tB) + m;
  const W = Math.max(1, Math.round(s1 - s0));
  const H = Math.max(1, Math.round(t1 - t0));
  const toSource = (X: number, Y: number): Point => {
    const s = X + s0, t = Y + t0;
    return [o0 + s * ux + t * px, o1 + s * uy + t * py];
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
  return { rgb: out, width: W, height: H, angleDeg: Math.round((-Math.atan2(uy, ux) * 180) / Math.PI * 10) / 10, toSource, alpha: outA };
}
