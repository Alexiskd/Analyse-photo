/**
 * Détourage local de la clé (sans IA, sans serveur) :
 * - PNG déjà détouré (ex. export « clé détourée » d'Analyse Photo) → canal alpha ;
 * - sinon seuil d'Otsu sur le gris lissé, polarité donnée par le bord de la photo (= fond),
 *   fermeture 3×3, plus grand objet, trous bouchés (rainures, anneau de tête).
 */
import type { Mask, Raster } from './types.ts';

export function toRaster(data: Uint8ClampedArray | Uint8Array, width: number, height: number): Raster {
  const n = width * height;
  const gray = new Float32Array(n);
  const alpha = new Uint8Array(n);
  let transparent = 0;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    gray[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
    alpha[i] = data[j + 3];
    if (data[j + 3] < 250) transparent++;
  }
  // Alpha utile seulement si une part notable de la photo est transparente (photo détourée).
  return { width, height, gray, alpha: transparent > n * 0.05 ? alpha : null };
}

export function otsu(values: Float32Array): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < values.length; i++) hist[Math.max(0, Math.min(255, Math.round(values[i])))]++;
  const total = values.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t + 0.5; }
  }
  return thr;
}

function box3(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) tmp[r + x] = (src[r + Math.max(0, x - 1)] + src[r + x] + src[r + Math.min(w - 1, x + 1)]) / 3;
  }
  for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - 1) * w, b = y * w, c = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) out[b + x] = (tmp[a + x] + tmp[b + x] + tmp[c + x]) / 3;
  }
  return out;
}

/** Dilatation (max) ou érosion (min) 3×3. */
function morph(src: Uint8Array, w: number, h: number, dilate: boolean): Uint8Array {
  const out = new Uint8Array(src.length);
  const v = dilate ? 1 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = dilate ? 0 : 1;
      for (let dy = -1; dy <= 1 && r !== v; dy++) {
        const yy = Math.max(0, Math.min(h - 1, y + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.max(0, Math.min(w - 1, x + dx));
          if (src[yy * w + xx] === v) { r = v; break; }
        }
      }
      out[y * w + x] = r;
    }
  }
  return out;
}

/** Garde le plus grand objet (4-connexité). */
function largest(mask: Uint8Array, w: number, h: number): Uint8Array {
  const label = new Int32Array(mask.length);
  const queue = new Int32Array(mask.length);
  let bestId = 0, bestArea = 0, id = 0;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p] || label[p]) continue;
    id++;
    let head = 0, tail = 0, area = 0;
    queue[tail++] = p;
    label[p] = id;
    while (head < tail) {
      const q = queue[head++];
      area++;
      const x = q % w, y = (q - x) / w;
      if (x > 0 && mask[q - 1] && !label[q - 1]) { label[q - 1] = id; queue[tail++] = q - 1; }
      if (x < w - 1 && mask[q + 1] && !label[q + 1]) { label[q + 1] = id; queue[tail++] = q + 1; }
      if (y > 0 && mask[q - w] && !label[q - w]) { label[q - w] = id; queue[tail++] = q - w; }
      if (y < h - 1 && mask[q + w] && !label[q + w]) { label[q + w] = id; queue[tail++] = q + w; }
    }
    if (area > bestArea) { bestArea = area; bestId = id; }
  }
  const out = new Uint8Array(mask.length);
  for (let p = 0; p < mask.length; p++) out[p] = label[p] === bestId && bestId ? 1 : 0;
  return out;
}

/** Bouche les trous : tout fond non relié au bord de la photo devient clé. */
function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  let tail = 0;
  const push = (p: number) => { if (!mask[p] && !seen[p]) { seen[p] = 1; queue[tail++] = p; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  for (let head = 0; head < tail; head++) {
    const q = queue[head];
    const x = q % w, y = (q - x) / w;
    if (x > 0) push(q - 1);
    if (x < w - 1) push(q + 1);
    if (y > 0) push(q - w);
    if (y < h - 1) push(q + w);
  }
  const out = new Uint8Array(mask.length);
  for (let p = 0; p < mask.length; p++) out[p] = mask[p] || !seen[p] ? 1 : 0;
  return out;
}

export function segment(r: Raster): Mask {
  const { width: w, height: h } = r;
  let field: Float32Array;
  let level: number;
  let source: Mask['source'];
  if (r.alpha) {
    field = Float32Array.from(r.alpha);
    level = 128;
    source = 'alpha';
  } else {
    const g = box3(r.gray, w, h);
    const t = otsu(g);
    // Médiane du cadre de la photo = fond.
    const border: number[] = [];
    const step = Math.max(1, Math.floor((w + h) / 400));
    for (let x = 0; x < w; x += step) border.push(g[x], g[(h - 1) * w + x]);
    for (let y = 0; y < h; y += step) border.push(g[y * w], g[y * w + w - 1]);
    border.sort((a, b) => a - b);
    const keyIsDark = border[border.length >> 1] > t;
    field = keyIsDark ? g.map((v) => 255 - v) : g;
    level = keyIsDark ? 255 - t : t;
    source = 'otsu';
  }
  let data: Uint8Array = new Uint8Array(w * h);
  for (let p = 0; p < data.length; p++) data[p] = field[p] >= level ? 1 : 0;
  data = morph(morph(data, w, h, true), w, h, false); // fermeture
  data = fillHoles(largest(data, w, h), w, h);
  return { width: w, height: h, data, field, level, source };
}

/** Échantillon du masque (plus proche voisin) ; hors photo = fond. */
export function inside(m: Mask, x: number, y: number): boolean {
  const xi = Math.round(x), yi = Math.round(y);
  return xi >= 0 && yi >= 0 && xi < m.width && yi < m.height && m.data[yi * m.width + xi] === 1;
}

/** Champ interpolé (bilinéaire) ; NaN hors photo. */
export function fieldAt(m: Mask, x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= m.width || y0 + 1 >= m.height) return NaN;
  const fx = x - x0, fy = y - y0, W = m.width, i = y0 * W + x0, f = m.field;
  return (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fy) + (f[i + W] * (1 - fx) + f[i + W + 1] * fx) * fy;
}
