/**
 * Moteur de reconnaissance de texture : sépare le MÉTAL du FOND par leur texture, sans IA.
 *
 * Descripteurs par pixel (taille de travail) :
 *  - luminosité rapportée au fond local (log) et écart de teinte au fond ;
 *  - grain fin (écart-type local, rayon 2) et grain large (rayon 6), en log ;
 *  - cohérence du tenseur de structure (rayon 4) : stries d'usinage, arêtes et bords du métal sont
 *    orientés (cohérence élevée), le grain d'un papier, d'un tissu ou d'un similicuir est isotrope ;
 *  - énergie du gradient (log).
 *
 * Apprentissage sur la photo elle-même :
 *  - métal = cœur (érodé) du détourage de la gomme de fond, objets ne touchant pas le bord ;
 *  - fond = bande au bord de la photo + fond loin de la clé.
 * Chaque classe est modélisée par une gaussienne (diagonale, robuste : médiane / MAD). Chaque pixel reçoit
 * un score log-vraisemblance métal − fond, lissé sur 5 × 5 px (une texture est une propriété de zone).
 * Découpe : score > 0, fermeture, trous remplis, ouverture.
 */
import { Gray, sobel } from './vision';
import { morph } from './bg-eraser';

export interface TextureFeatures {
  /** Nombre de descripteurs par pixel. */
  dims: number;
  /** Descripteurs (pixel i, descripteur k) en [i * dims + k]. */
  data: Float32Array;
  names: string[];
}

export interface TextureCut {
  /** Masque métal (0/1) à la taille de travail. */
  mask: Uint8Array;
  /** Score métal − fond par pixel (lissé) : > 0 = métal. */
  score: Float32Array;
  /** Séparation des deux textures (distance moyenne entre classes, en écarts-types). */
  separation: number;
  /** Descripteurs les plus discriminants (nom, écart en écarts-types). */
  discriminants: Array<[string, number]>;
}

const NAMES = ['luminosité', 'teinte', 'grain fin', 'grain large', 'cohérence', 'énergie'];

/** Somme sur une fenêtre carrée (images intégrales). */
export function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/** Descripteurs de texture de chaque pixel. */
export function textureFeatures(
  channels: [Uint8Array, Uint8Array, Uint8Array],
  gray: Gray,
  bgAt: (x: number, y: number) => [number, number, number],
): TextureFeatures {
  const [R, G, B] = channels;
  const { width: w, height: h, data: g } = gray;
  const n = w * h;
  const v = new Float32Array(n), v2 = new Float32Array(n);
  for (let i = 0; i < n; i++) { v[i] = g[i]; v2[i] = g[i] * g[i]; }
  const m2 = boxMean(v, w, h, 2), q2 = boxMean(v2, w, h, 2);
  const m6 = boxMean(v, w, h, 6), q6 = boxMean(v2, w, h, 6);
  const { dx, dy } = sobel(gray);
  const jxx = new Float32Array(n), jyy = new Float32Array(n), jxy = new Float32Array(n);
  for (let i = 0; i < n; i++) { jxx[i] = dx[i] * dx[i]; jyy[i] = dy[i] * dy[i]; jxy[i] = dx[i] * dy[i]; }
  const sxx = boxMean(jxx, w, h, 4), syy = boxMean(jyy, w, h, 4), sxy = boxMean(jxy, w, h, 4);
  const dims = NAMES.length;
  const data = new Float32Array(n * dims);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const e = bgAt(x, y);
      const le = e[0] + e[1] + e[2] + 1, lp = R[i] + G[i] + B[i] + 1;
      const dc = Math.abs(R[i] / lp - e[0] / le) + Math.abs(G[i] / lp - e[1] / le) + Math.abs(B[i] / lp - e[2] / le);
      const sdF = Math.sqrt(Math.max(0, q2[i] - m2[i] * m2[i]));
      const sdC = Math.sqrt(Math.max(0, q6[i] - m6[i] * m6[i]));
      const tr = sxx[i] + syy[i];
      const coh = tr > 1e-3 ? Math.sqrt((sxx[i] - syy[i]) ** 2 + 4 * sxy[i] ** 2) / tr : 0;
      const o = i * dims;
      data[o] = Math.log(lp / le);
      data[o + 1] = dc;
      data[o + 2] = Math.log1p(sdF);
      data[o + 3] = Math.log1p(sdC);
      data[o + 4] = coh;
      data[o + 5] = Math.log1p(tr / 64);
    }
  }
  return { dims, data, names: NAMES };
}

/** Gaussienne diagonale robuste (médiane, MAD) d'un échantillon de pixels. */
export function fitClass(f: TextureFeatures, idx: number[]): { mu: number[]; sd: number[] } {
  const { dims, data } = f;
  const step = Math.max(1, Math.floor(idx.length / 20000));
  const mu: number[] = [], sd: number[] = [];
  for (let k = 0; k < dims; k++) {
    const vals: number[] = [];
    for (let j = 0; j < idx.length; j += step) vals.push(data[idx[j] * dims + k]);
    vals.sort((a, b) => a - b);
    const m = vals[vals.length >> 1];
    const dev = vals.map((x) => Math.abs(x - m)).sort((a, b) => a - b);
    mu.push(m);
    sd.push(Math.max(1.4826 * dev[dev.length >> 1], k === 1 ? 0.005 : k === 4 ? 0.03 : 0.05));
  }
  return { mu, sd };
}

/**
 * Découpe du métal par la texture.
 * @param seed masque de la gomme de fond (taille de travail) : sert à apprendre les deux textures.
 * @returns null si l'apprentissage est impossible (trop peu de métal ou de fond, textures non séparables).
 */
export function textureCut(
  channels: [Uint8Array, Uint8Array, Uint8Array],
  gray: Gray,
  bgAt: (x: number, y: number) => [number, number, number],
  seed: Uint8Array,
  /** Descripteurs déjà calculés (sinon calculés ici). */
  getFeatures?: () => TextureFeatures,
): TextureCut | null {
  const { width: w, height: h } = gray;
  const n = w * h;
  const f = getFeatures ? getFeatures() : textureFeatures(channels, gray, bgAt);
  // Métal : cœur du détourage (érodé de 3 px), objets qui ne touchent pas le bord de la photo.
  const core = morph(seed, w, h, 3, false);
  const comp = new Int32Array(n);
  const metal: number[] = [];
  let id = 0;
  for (let s0 = 0; s0 < n; s0++) {
    if (!core[s0] || comp[s0]) continue;
    id++;
    const q = [s0];
    comp[s0] = id;
    let border = false;
    for (let k = 0; k < q.length; k++) {
      const i = q[k], x = i % w, y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && core[j] && !comp[j]) { comp[j] = id; q.push(j); }
      }
    }
    if (!border && q.length >= 30) for (const i of q) metal.push(i);
  }
  // Fond : bande au bord (6 %) hors métal, et fond de la gomme loin de la clé (> 8 px).
  const near = morph(seed, w, h, 8, true);
  const band = Math.max(4, Math.round(Math.min(w, h) * 0.06));
  const bg: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (comp[i] && metal.length) continue;
      const atBorder = x < band || y < band || x >= w - band || y >= h - band;
      if ((atBorder && !core[i]) || !near[i]) bg.push(i);
    }
  }
  if (metal.length < 200 || bg.length < 500) return null;
  return classify(f, metal, bg, w, h);
}

/** Classe chaque pixel métal / fond à partir d'échantillons des deux textures, puis nettoie le masque. */
export function classify(f: TextureFeatures, metal: number[], bg: number[], w: number, h: number): TextureCut | null {
  const n = w * h;
  const M = fitClass(f, metal), Bk = fitClass(f, bg);
  // Séparation par descripteur (écart des médianes en écarts-types combinés).
  const sepK = M.mu.map((m, k) => Math.abs(m - Bk.mu[k]) / Math.sqrt(M.sd[k] ** 2 + Bk.sd[k] ** 2));
  const separation = sepK.reduce((a, b) => a + b, 0) / sepK.length;
  if (Math.max(...sepK) < 1) return null;
  // Score log-vraisemblance (gaussiennes diagonales, résidus bornés à 4 écarts-types).
  const raw = new Float32Array(n);
  const { dims, data } = f;
  for (let i = 0; i < n; i++) {
    let s = 0, far = 0;
    for (let k = 0; k < dims; k++) {
      const x = data[i * dims + k];
      const zmRaw = Math.abs(x - M.mu[k]) / M.sd[k];
      const zm = Math.min(4, zmRaw);
      const zb = Math.min(4, Math.abs(x - Bk.mu[k]) / Bk.sd[k]);
      s += 0.5 * (zb * zb - zm * zm) + Math.log(Bk.sd[k] / M.sd[k]);
      far = Math.max(far, zmRaw);
    }
    // Nouveauté : un pixel très loin de la texture du métal sur un descripteur (autre objet : stylo,
    // carton…) n'est pas du métal, même s'il est encore plus loin du fond.
    raw[i] = far > 6 ? Math.min(s, -8) : s;
  }
  const score = boxMean(raw, w, h, 2);
  let mask: Uint8Array = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = score[i] > 0 ? 1 : 0;
  const r = Math.max(2, Math.round(Math.min(w, h) * 0.004));
  mask = morph(morph(mask, w, h, r, true), w, h, r, false);
  fillAllHoles(mask, w, h);
  mask = morph(morph(mask, w, h, 2, false), w, h, 2, true);
  const discriminants = sepK
    .map((s, k) => [NAMES[k], Math.round(s * 10) / 10] as [string, number])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  return { mask, score, separation: Math.round(separation * 100) / 100, discriminants };
}

/**
 * Découpe par la texture à partir de graines données : pixels de métal (ex. le long de la ligne
 * tête → pointe cliquée par l'utilisateur) et fond (bande au bord de la photo, hors graines).
 */
export function textureCutFromSeeds(
  channels: [Uint8Array, Uint8Array, Uint8Array],
  gray: Gray,
  bgAt: (x: number, y: number) => [number, number, number],
  metal: number[],
  /** Descripteurs déjà calculés pour cette photo (évite de les recalculer à chaque appel). */
  features?: TextureFeatures,
): TextureCut | null {
  const { width: w, height: h } = gray;
  const f = features ?? textureFeatures(channels, gray, bgAt);
  const isMetal = new Uint8Array(w * h);
  for (const i of metal) isMetal[i] = 1;
  const band = Math.max(4, Math.round(Math.min(w, h) * 0.06));
  const bg: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!isMetal[i] && (x < band || y < band || x >= w - band || y >= h - band)) bg.push(i);
  }
  if (metal.length < 30 || bg.length < 500) return null;
  return classify(f, metal, bg, w, h);
}

/** Remplit les zones de fond non reliées au bord de l'image (anneau de clé compris : garde le détourage plein). */
function fillAllHoles(mask: Uint8Array, w: number, h: number): void {
  const seen = new Uint8Array(w * h);
  const q: number[] = [];
  const push = (i: number) => { if (!mask[i] && !seen[i]) { seen[i] = 1; q.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  for (let k = 0; k < q.length; k++) {
    const i = q[k], x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  for (let i = 0; i < mask.length; i++) if (!mask[i] && !seen[i]) mask[i] = 1;
}
