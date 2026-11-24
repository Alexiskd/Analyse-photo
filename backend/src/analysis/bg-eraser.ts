/**
 * Gomme de fond locale, sans IA (« background eraser »).
 *
 * 1. Modèle du fond : la photo est découpée en tuiles ; la couleur médiane des tuiles de fond est
 *    ajustée par une surface quadratique par canal (éclairage non uniforme, vignettage). Les tuiles
 *    qui s'en écartent (clé, bande sombre, objets) sont rejetées par itérations successives.
 * 2. Classement de chaque pixel par rapport au fond attendu à cet endroit :
 *    - teinte nettement différente (chromaticité > 0,065) → objet (laiton, nickel chaud) ;
 *    - nettement plus clair que le fond → objet (reflet du métal) ;
 *    - très sombre (< ×0,25) → objet ;
 *    - plus sombre, ou teinte un peu différente → ombre OU métal : objet seulement s'il est texturé
 *      (écart-type local > 6 ; l'ombre et le papier sont lisses) ;
 *    - sinon → fond (l'ombre portée lisse reste donc du fond).
 * 3. Nettoyage : fermeture, remplissage des trous (le métal uniforme entre deux contours), ouverture.
 */
import { Gray, canny, medianBlur5, resizeArea, sobel } from './vision';

export interface EraserResult {
  /** Masque objet (0/1) à la taille de travail. */
  mask: Uint8Array;
  gray: Gray;
  edges: Uint8Array;
  /** Couleur de fond attendue au centre de la photo. */
  background: [number, number, number];
}

export interface EraserOptions {
  /** Écart de chromaticité (somme |Δr|+|Δg|+|Δb|) au-delà duquel un pixel est de l'objet. */
  chroma?: number;
  /** Rapport de luminosité au-delà duquel un pixel plus clair que le fond est de l'objet. */
  brighter?: number;
  /** Écart-type local (gris) au-delà duquel un pixel sombre est texturé (métal). */
  texture?: number;
}

/** Résout A·x = b (6×6) par élimination de Gauss avec pivot partiel. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-9) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

const basis = (x: number, y: number) => [1, x, y, x * x, x * y, y * y];

/** Surface quadratique de fond par canal, ajustée sur les médianes des tuiles de fond. */
export function backgroundModel(R: Uint8Array, G: Uint8Array, B: Uint8Array, w: number, h: number) {
  const tile = Math.max(8, Math.round(Math.min(w, h) / 24));
  const tiles: Array<{ x: number; y: number; c: [number, number, number] }> = [];
  const med = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  for (let ty = 0; ty + tile <= h; ty += tile) {
    for (let tx = 0; tx + tile <= w; tx += tile) {
      const r: number[] = [], g: number[] = [], b: number[] = [];
      for (let y = ty; y < ty + tile; y += 2) for (let x = tx; x < tx + tile; x += 2) {
        const i = y * w + x;
        r.push(R[i]); g.push(G[i]); b.push(B[i]);
      }
      tiles.push({ x: (tx + tile / 2) / w - 0.5, y: (ty + tile / 2) / h - 0.5, c: [med(r), med(g), med(b)] });
    }
  }
  // Départ : tuiles proches de la luminosité médiane ; puis ajustement / rejet des écarts.
  const lum = (c: number[]) => c[0] + c[1] + c[2];
  const mL = med(tiles.map((t) => lum(t.c)));
  let keep = tiles.map((t) => Math.abs(lum(t.c) - mL) < 0.2 * mL);
  let coef: number[][] = [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]];
  coef.forEach((c, k) => (c[0] = med(tiles.map((t) => t.c[k]))));
  const at = (cf: number[], x: number, y: number) => basis(x, y).reduce((s, v, j) => s + v * cf[j], 0);
  for (let it = 0; it < 4; it++) {
    const used = tiles.filter((_, i) => keep[i]);
    if (used.length < 8) break;
    coef = [0, 1, 2].map((k) => {
      const A = Array.from({ length: 6 }, () => new Array(6).fill(0));
      const bb = new Array(6).fill(0);
      for (const t of used) {
        const f = basis(t.x, t.y);
        for (let a = 0; a < 6; a++) {
          bb[a] += f[a] * t.c[k];
          for (let c = 0; c < 6; c++) A[a][c] += f[a] * f[c];
        }
      }
      return solve(A, bb) ?? coef[k];
    });
    // Rejet : écart de luminosité > 10 % ou de teinte > 0,02 par rapport à la surface.
    keep = tiles.map((t) => {
      const e = [0, 1, 2].map((k) => at(coef[k], t.x, t.y));
      const le = lum(e) || 1;
      const lt = lum(t.c) || 1;
      const dc = Math.abs(t.c[0] / lt - e[0] / le) + Math.abs(t.c[1] / lt - e[1] / le) + Math.abs(t.c[2] / lt - e[2] / le);
      return Math.abs(lt / le - 1) < 0.1 && dc < 0.02;
    });
  }
  return (x: number, y: number): [number, number, number] => {
    const nx = x / w - 0.5, ny = y / h - 0.5;
    return [at(coef[0], nx, ny), at(coef[1], nx, ny), at(coef[2], nx, ny)];
  };
}

/** Morphologie carrée (rayon r), séparable : dilatation (max) ou érosion (min). */
function morph(src: Uint8Array, w: number, h: number, r: number, dilate: boolean): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = dilate ? 0 : 1;
    for (let k = -r; k <= r; k++) {
      const xx = x + k;
      const s = xx < 0 || xx >= w ? (dilate ? 0 : 1) : src[y * w + xx];
      v = dilate ? v | s : v & s;
    }
    tmp[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = dilate ? 0 : 1;
    for (let k = -r; k <= r; k++) {
      const yy = y + k;
      const s = yy < 0 || yy >= h ? (dilate ? 0 : 1) : tmp[yy * w + x];
      v = dilate ? v | s : v & s;
    }
    out[y * w + x] = v;
  }
  return out;
}

/**
 * Remplit les trous du masque (zones de fond qui ne touchent pas le bord de l'image) : métal lisse
 * ou reflet entouré de métal texturé. Exception : l'ombre portée coincée entre la clé et le liseré de
 * son bord flou. Un trou n'est laissé vide que s'il est surtout « ombre » (plus sombre que le fond,
 * même teinte, lisse) ET qu'il longe le fond extérieur (bande mince le long du contour), alors qu'une
 * zone lisse du métal est entourée de clé.
 */
function fillHoles(mask: Uint8Array, w: number, h: number, shadowLike: Uint8Array, r: number): void {
  const n = w * h;
  // Fond extérieur (relié au bord de l'image), puis sa dilatation : le voisinage du contour.
  const outside = new Uint8Array(n);
  const q0: number[] = [];
  const seed = (i: number) => { if (!mask[i] && !outside[i]) { outside[i] = 1; q0.push(i); } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  for (let k = 0; k < q0.length; k++) {
    const i = q0[k], x = i % w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < n - w) seed(i + w);
  }
  const nearOut = morph(outside, w, h, 2 * r + 4, true);
  const zone = new Uint8Array(n);
  for (let s0 = 0; s0 < n; s0++) {
    if (mask[s0] || outside[s0] || zone[s0]) continue;
    const q = [s0];
    zone[s0] = 1;
    let shadow = 0, near = 0;
    for (let k = 0; k < q.length; k++) {
      const i = q[k], x = i % w;
      shadow += shadowLike[i];
      near += nearOut[i];
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]) {
        if (j >= 0 && !mask[j] && !zone[j]) { zone[j] = 1; q.push(j); }
      }
    }
    const castShadow = shadow >= 0.6 * q.length && near >= 0.6 * q.length && q.length >= Math.max(60, n * 0.0015);
    if (!castShadow) for (const i of q) mask[i] = 1;
  }
}

export function eraseBackground(
  channels: [Uint8Array, Uint8Array, Uint8Array],
  grayWork: Gray,
  opts: EraserOptions = {},
): EraserResult {
  const [R, G, B] = channels;
  const { width: w, height: h } = grayWork;
  const n = w * h;
  const gray = medianBlur5(grayWork);
  const edges = canny(gray, 40, 100, sobel(gray));
  const bg = backgroundModel(R, G, B, w, h);
  const chromaT = opts.chroma ?? 0.065;
  const brighterT = opts.brighter ?? 1.1;
  const textureT = opts.texture ?? 6;

  // Écart-type local (rayon 2) du gris, par images intégrales.
  const I1 = new Float64Array((w + 1) * (h + 1)), I2 = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let a = 0, b = 0;
    for (let x = 0; x < w; x++) {
      const v = gray.data[y * w + x];
      a += v; b += v * v;
      I1[(y + 1) * (w + 1) + x + 1] = I1[y * (w + 1) + x + 1] + a;
      I2[(y + 1) * (w + 1) + x + 1] = I2[y * (w + 1) + x + 1] + b;
    }
  }
  const sd = (x: number, y: number) => {
    const x0 = Math.max(0, x - 2), x1 = Math.min(w, x + 3), y0 = Math.max(0, y - 2), y1 = Math.min(h, y + 3);
    const k = (x1 - x0) * (y1 - y0);
    const s1 = I1[y1 * (w + 1) + x1] - I1[y0 * (w + 1) + x1] - I1[y1 * (w + 1) + x0] + I1[y0 * (w + 1) + x0];
    const s2 = I2[y1 * (w + 1) + x1] - I2[y0 * (w + 1) + x1] - I2[y1 * (w + 1) + x0] + I2[y0 * (w + 1) + x0];
    const m = s1 / k;
    return Math.sqrt(Math.max(0, s2 / k - m * m));
  };

  let mask: Uint8Array = new Uint8Array(n);
  const shadowLike = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const e = bg(x, y);
      const le = e[0] + e[1] + e[2] || 1;
      const lp = R[i] + G[i] + B[i] || 1;
      const ratio = lp / le;
      const dc = Math.abs(R[i] / lp - e[0] / le) + Math.abs(G[i] / lp - e[1] / le) + Math.abs(B[i] / lp - e[2] / le);
      // L'ombre prend un léger reflet chaud du métal (écart de teinte ≈ 0,045 mesuré) : une teinte
      // modérément différente ne suffit donc pas, il faut aussi la texture du métal.
      let fg = false;
      if (ratio > brighterT || ratio < 0.25) fg = true;
      else if (dc > chromaT) fg = true;
      else if (ratio < 0.93 || dc > chromaT / 2) fg = sd(x, y) > textureT;
      mask[i] = fg ? 1 : 0;
      if (!fg && ratio >= 0.25 && ratio < 0.95 && dc <= chromaT) shadowLike[i] = 1;
    }
  }
  // Nettoyage : fermeture (relie le métal autour des zones lisses), trous remplis, ouverture.
  const r = Math.max(2, Math.round(Math.min(w, h) * 0.004));
  mask = morph(morph(mask, w, h, r, true), w, h, r, false);
  fillHoles(mask, w, h, shadowLike, r);
  // Ouverture : retire les liserés fins (bord flou de l'ombre) et les poussières.
  mask = morph(morph(mask, w, h, 2, false), w, h, 2, true);
  const c = bg(w / 2, h / 2);
  return { mask, gray, edges, background: [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])] };
}

export { resizeArea };
