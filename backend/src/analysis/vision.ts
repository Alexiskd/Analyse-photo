/**
 * Primitives de vision en TypeScript pur (portage des appels OpenCV de la v2.5).
 * Aucune dépendance native : les images arrivent déjà décodées en RGB brut.
 */

export interface Gray {
  data: Uint8Array;
  width: number;
  height: number;
}

export type Circle = [cx: number, cy: number, r: number];

const reflect101 = (i: number, n: number): number => {
  if (n === 1) return 0;
  while (i < 0 || i >= n) i = i < 0 ? -i : 2 * n - 2 - i;
  return i;
};
const clampIdx = (i: number, n: number): number => (i < 0 ? 0 : i >= n ? n - 1 : i);

/** cv2.COLOR_RGB2GRAY : 0.299 R + 0.587 G + 0.114 B. */
export function rgbToGray(rgb: Uint8Array, width: number, height: number): Gray {
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 3) {
    data[i] = Math.round(0.299 * rgb[j] + 0.587 * rgb[j + 1] + 0.114 * rgb[j + 2]);
  }
  return { data, width, height };
}

/** Variance du Laplacien (noyau 3x3 de cv2.Laplacian ksize=1), bord BORDER_REFLECT_101. */
export function laplacianVariance(g: Gray, x0 = 0, y0 = 0, x1 = g.width, y1 = g.height): number {
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return 0;
  const at = (x: number, y: number) => g.data[(y0 + reflect101(y, h)) * g.width + x0 + reflect101(x, w)];
  let sum = 0;
  let sq = 0;
  for (let y = 0; y < h; y++) {
    const interiorY = y > 0 && y < h - 1;
    const row = (y0 + y) * g.width + x0;
    for (let x = 0; x < w; x++) {
      let v: number;
      if (interiorY && x > 0 && x < w - 1) {
        const i = row + x;
        v = g.data[i - 1] + g.data[i + 1] + g.data[i - g.width] + g.data[i + g.width] - 4 * g.data[i];
      } else {
        v = at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1) - 4 * at(x, y);
      }
      sum += v;
      sq += v * v;
    }
  }
  const n = w * h;
  const mean = sum / n;
  return sq / n - mean * mean;
}

/** Pourcentages de reflets (V > 245 et S < 55 en HSV 8 bits) et de zones sombres (gris < 35). */
export function glareAndDark(rgb: Uint8Array, gray: Gray): { glare: number; dark: number } {
  let glare = 0;
  let dark = 0;
  const n = gray.width * gray.height;
  for (let i = 0, j = 0; i < n; i++, j += 3) {
    const r = rgb[j];
    const gg = rgb[j + 1];
    const b = rgb[j + 2];
    const v = Math.max(r, gg, b);
    if (v > 245) {
      const s = v === 0 ? 0 : Math.round(((v - Math.min(r, gg, b)) * 255) / v);
      if (s < 55) glare++;
    }
    if (gray.data[i] < 35) dark++;
  }
  return { glare: (glare / n) * 100, dark: (dark / n) * 100 };
}

/** Coefficients d'une réduction par moyenne de surface (cv2.INTER_AREA) sur un axe. */
/** Poids de la moyenne de surface : pour chaque pixel cible, premier pixel source, nombre de pixels et poids (à plat). */
function areaWeights(src: number, dst: number): { start: Int32Array; count: Int32Array; offset: Int32Array; k: Float64Array } {
  const ratio = src / dst;
  const start = new Int32Array(dst), count = new Int32Array(dst), offset = new Int32Array(dst + 1);
  const ks: number[] = [];
  for (let d = 0; d < dst; d++) {
    const a = d * ratio;
    const b = Math.min(src, (d + 1) * ratio);
    offset[d] = ks.length;
    let first = -1;
    for (let s = Math.floor(a); s < Math.ceil(b); s++) {
      const cover = Math.min(b, s + 1) - Math.max(a, s);
      if (cover > 1e-9) {
        if (first < 0) first = s;
        ks.push(cover / (b - a));
      }
    }
    start[d] = first < 0 ? 0 : first;
    count[d] = ks.length - offset[d];
  }
  offset[dst] = ks.length;
  return { start, count, offset, k: Float64Array.from(ks) };
}

/** Réduction d'échelle par moyenne de surface (scale <= 1). */
export function resizeArea(g: Gray, scale: number): Gray {
  if (scale >= 1) return { data: g.data.slice(), width: g.width, height: g.height };
  return resizeAreaStrided(g.data, g.width, g.height, 1, 0, scale);
}

/**
 * Moyenne de surface d'un canal lu avec un pas (stride) et un décalage : ex. canal c d'une image RGB entrelacée
 * (stride 3, offset c), sans copier le canal à pleine taille.
 */
export function resizeAreaStrided(src: Uint8Array, width: number, height: number, stride: number, offset: number, scale: number): Gray {
  if (scale >= 1) {
    const d = new Uint8Array(width * height);
    for (let i = 0; i < d.length; i++) d[i] = src[i * stride + offset];
    return { data: d, width, height };
  }
  const g = { width, height };
  const nw = Math.max(1, Math.round(g.width * scale));
  const nh = Math.max(1, Math.round(g.height * scale));
  const wx = areaWeights(g.width, nw);
  const wy = areaWeights(g.height, nh);
  const tmp = new Float32Array(nw * g.height);
  for (let y = 0; y < g.height; y++) {
    const row = y * g.width;
    for (let x = 0; x < nw; x++) {
      let acc = 0;
      const s0 = row + wx.start[x], o = wx.offset[x], c = wx.count[x];
      for (let j = 0; j < c; j++) acc += src[(s0 + j) * stride + offset] * wx.k[o + j];
      tmp[y * nw + x] = acc;
    }
  }
  const data = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const s0 = wy.start[y], o = wy.offset[y], c = wy.count[y];
    for (let x = 0; x < nw; x++) {
      let acc = 0;
      for (let j = 0; j < c; j++) acc += tmp[(s0 + j) * nw + x] * wy.k[o + j];
      data[y * nw + x] = Math.min(255, Math.max(0, Math.round(acc)));
    }
  }
  return { data, width: nw, height: nh };
}

/** Filtre médian 5x5 (cv2.medianBlur ksize=5), histogramme glissant, bord répliqué. */
export function medianBlur5(g: Gray): Gray {
  const { width: w, height: h } = g;
  const out = new Uint8Array(w * h);
  const hist = new Int32Array(256);
  const half = 12; // index médian dans 25 valeurs
  for (let y = 0; y < h; y++) {
    hist.fill(0);
    for (let dy = -2; dy <= 2; dy++) {
      const row = clampIdx(y + dy, h) * w;
      for (let dx = -2; dx <= 2; dx++) hist[g.data[row + clampIdx(dx, w)]]++;
    }
    let med = 0;
    let lt = 0;
    while (lt + hist[med] <= half) lt += hist[med++];
    out[y * w] = med;
    for (let x = 1; x < w; x++) {
      const xo = clampIdx(x - 3, w);
      const xi = clampIdx(x + 2, w);
      for (let dy = -2; dy <= 2; dy++) {
        const row = clampIdx(y + dy, h) * w;
        const vo = g.data[row + xo];
        const vi = g.data[row + xi];
        hist[vo]--;
        if (vo < med) lt--;
        hist[vi]++;
        if (vi < med) lt++;
      }
      while (lt > half) lt -= hist[--med];
      while (lt + hist[med] <= half) lt += hist[med++];
      out[y * w + x] = med;
    }
  }
  return { data: out, width: w, height: h };
}

/** Gradients de Sobel 3x3, bord répliqué. */
export function sobel(g: Gray): { dx: Int16Array; dy: Int16Array } {
  const { width: w, height: h, data } = g;
  const dx = new Int16Array(w * h);
  const dy = new Int16Array(w * h);
  for (let y = 0; y < h; y++) {
    const ym = clampIdx(y - 1, h) * w;
    const y0 = y * w;
    const yp = clampIdx(y + 1, h) * w;
    for (let x = 0; x < w; x++) {
      const xm = clampIdx(x - 1, w);
      const xp = clampIdx(x + 1, w);
      dx[y0 + x] =
        data[ym + xp] - data[ym + xm] + 2 * (data[y0 + xp] - data[y0 + xm]) + data[yp + xp] - data[yp + xm];
      dy[y0 + x] =
        data[yp + xm] - data[ym + xm] + 2 * (data[yp + x] - data[ym + x]) + data[yp + xp] - data[ym + xp];
    }
  }
  return { dx, dy };
}

/** Détecteur de contours de Canny (norme L1, comme cv2.Canny par défaut). Retourne 255/0. */
export function canny(g: Gray, low: number, high: number, grad = sobel(g)): Uint8Array {
  const { width: w, height: h } = g;
  const { dx, dy } = grad;
  const mag = new Int32Array(w * h);
  for (let i = 0; i < mag.length; i++) mag[i] = Math.abs(dx[i]) + Math.abs(dy[i]);
  // 0 = non contour, 1 = faible, 2 = fort
  const state = new Uint8Array(w * h);
  const TAN22 = 0.4142135623730951;
  const stack: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const m = mag[i];
      if (m <= low) continue;
      const ax = Math.abs(dx[i]);
      const ay = Math.abs(dy[i]);
      let a: number;
      let b: number;
      if (ay <= ax * TAN22) {
        a = mag[i - 1];
        b = mag[i + 1];
      } else if (ay >= ax / TAN22) {
        a = mag[i - w];
        b = mag[i + w];
      } else if ((dx[i] > 0) === (dy[i] > 0)) {
        a = mag[i - w - 1];
        b = mag[i + w + 1];
      } else {
        a = mag[i - w + 1];
        b = mag[i + w - 1];
      }
      if (m > a && m >= b) {
        if (m > high) {
          state[i] = 2;
          stack.push(i);
        } else state[i] = 1;
      }
    }
  }
  while (stack.length) {
    const i = stack.pop()!;
    for (const o of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) {
      const j = i + o;
      if (state[j] === 1) {
        state[j] = 2;
        stack.push(j);
      }
    }
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) if (state[i] === 2) out[i] = 255;
  return out;
}

export interface HoughOptions {
  dp: number;
  minDist: number;
  param1: number;
  param2: number;
  minRadius: number;
  maxRadius: number;
}

/** Ajustement algébrique (Kåsa) sur les points de contour proches du cercle estimé. */
function fitCircle(ex: number[], ey: number[], cx: number, cy: number, r: number, band: number): Circle | null {
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  for (let p = 0; p < ex.length; p++) {
    const x = ex[p] - cx;
    const y = ey[p] - cy;
    if (Math.abs(Math.hypot(x, y) - r) > band) continue;
    const z = x * x + y * y;
    n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
  }
  if (n < 20) return null;
  // Résout [sxx sxy sx; sxy syy sy; sx sy n] [a b c]^T = [sxz syz sz]^T (x² + y² = a x + b y + c)
  const m = [
    [sxx, sxy, sx, sxz],
    [sxy, syy, sy, syz],
    [sx, sy, n, sz],
  ];
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let row = col + 1; row < 3; row++) if (Math.abs(m[row][col]) > Math.abs(m[piv][col])) piv = row;
    [m[col], m[piv]] = [m[piv], m[col]];
    if (Math.abs(m[col][col]) < 1e-9) return null;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const f = m[row][col] / m[col][col];
      for (let k = col; k < 4; k++) m[row][k] -= f * m[col][k];
    }
  }
  const a = m[0][3] / m[0][0];
  const b = m[1][3] / m[1][1];
  const c = m[2][3] / m[2][2];
  const rr = Math.sqrt(c + (a * a + b * b) / 4);
  if (!Number.isFinite(rr) || Math.abs(rr - r) > band) return null;
  return [cx + a / 2, cy + b / 2, rr];
}

/** Affinage itératif : bande large d'abord (centre approximatif), puis bande étroite. */
function refineCircle(ex: number[], ey: number[], c: Circle): Circle {
  let cur = c;
  for (const band of [Math.max(4, cur[2] * 0.1), 3, 2, 1.5]) {
    const next = fitCircle(ex, ey, cur[0], cur[1], cur[2], band);
    if (!next) break;
    cur = next;
  }
  return cur;
}

/** Transformée de Hough circulaire par gradient (équivalent de cv2.HOUGH_GRADIENT). */
export function houghCircles(g: Gray, o: HoughOptions): Circle[] {
  const { width: w, height: h } = g;
  const grad = sobel(g);
  const edges = canny(g, Math.max(1, o.param1 / 2), o.param1, grad);
  const aw = Math.ceil(w / o.dp) + 2;
  const ah = Math.ceil(h / o.dp) + 2;
  const acc = new Int32Array(aw * ah);
  const ex: number[] = [];
  const ey: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!edges[i]) continue;
      const vx = grad.dx[i];
      const vy = grad.dy[i];
      const m = Math.hypot(vx, vy);
      if (m === 0) continue;
      ex.push(x);
      ey.push(y);
      const nx = vx / m;
      const ny = vy / m;
      for (const sign of [1, -1]) {
        let last = -1;
        for (let r = o.minRadius; r <= o.maxRadius; r++) {
          const cx = Math.floor((x + sign * r * nx) / o.dp);
          const cy = Math.floor((y + sign * r * ny) / o.dp);
          if (cx < 0 || cy < 0 || cx >= aw || cy >= ah) break;
          const k = cy * aw + cx;
          if (k !== last) acc[k]++;
          last = k;
        }
      }
    }
  }
  // Lissage 3x3 de l'accumulateur (poids 1-2-1, total 16, ramené à /4) : les votes d'un même centre
  // se dispersent sur quelques cellules ; un pic concentré sur une seule cellule garde sa valeur.
  const raw = acc.slice();
  for (let y = 1; y < ah - 1; y++) {
    for (let x = 1; x < aw - 1; x++) {
      const k = y * aw + x;
      acc[k] = Math.round(
        (4 * raw[k] + 2 * (raw[k - 1] + raw[k + 1] + raw[k - aw] + raw[k + aw]) +
          raw[k - aw - 1] + raw[k - aw + 1] + raw[k + aw - 1] + raw[k + aw + 1]) / 4,
      );
    }
  }
  const centers: number[] = [];
  for (let y = 1; y < ah - 1; y++) {
    for (let x = 1; x < aw - 1; x++) {
      const k = y * aw + x;
      const v = acc[k];
      if (v > o.param2 && v > acc[k - 1] && v >= acc[k + 1] && v > acc[k - aw] && v >= acc[k + aw]) centers.push(k);
    }
  }
  centers.sort((a, b) => acc[b] - acc[a]);
  const found: Circle[] = [];
  const minDist2 = o.minDist * o.minDist;
  const bins = new Float64Array(o.maxRadius + 3);
  for (const k of centers.slice(0, 400)) {
    const cx = ((k % aw) + 0.5) * o.dp;
    const cy = (Math.floor(k / aw) + 0.5) * o.dp;
    if (found.some(([fx, fy]) => (fx - cx) ** 2 + (fy - cy) ** 2 < minDist2)) continue;
    bins.fill(0);
    for (let p = 0; p < ex.length; p++) {
      const d = Math.hypot(ex[p] - cx, ey[p] - cy);
      if (d >= o.minRadius && d <= o.maxRadius) bins[Math.round(d)]++;
    }
    let bestR = 0;
    let bestCount = 0;
    let bestScore = 0;
    for (let r = o.minRadius; r <= o.maxRadius; r++) {
      const count = bins[r - 1] + bins[r] + bins[r + 1];
      const score = count / r;
      if (score > bestScore) {
        bestScore = score;
        bestCount = count;
        bestR = r;
      }
    }
    if (bestCount > o.param2) {
      const refined = (bins[bestR - 1] * (bestR - 1) + bins[bestR] * bestR + bins[bestR + 1] * (bestR + 1)) / bestCount;
      found.push(refineCircle(ex, ey, [cx, cy, refined]));
    }
  }
  return found;
}
