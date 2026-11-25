/**
 * Découpage par TROIS FILTRES : IA, texture, palette. D'autres objets peuvent être sur la photo
 * (stylo, pièce, carton…) : chaque filtre donne, pour chaque pixel, une probabilité « métal de la clé ».
 *
 * 0. Objet de référence (graine) : parmi les objets du masque IA (rembg) s'il existe, sinon de
 *    la gomme de fond, celui qui ressemble le plus à du métal (peu saturé, texturé, allongé).
 * 1. Filtre TEXTURE  : moteur de texture appris sur la graine (texture.ts), score → probabilité.
 * 2. Filtre PALETTE  : couleurs de la clé (k-moyennes sur la graine) contre couleurs du reste de la photo
 *    (fond ET autres objets) ; probabilité = d_reste / (d_clé + d_reste).
 * 3. Filtre IA       : masque IA (1 / 0), s'il existe.
 * Fusion : moyenne des filtres disponibles > 0,5. Bord exact : celui de la gomme de fond.
 */
import { Gray } from './vision';
import { morph } from './bg-eraser';
import { TextureCut, TextureFeatures, textureCut } from './texture';
import { kmeans } from './palette';

export interface FilterReport {
  /** Filtres utilisés. */
  used: Array<'ia' | 'texture' | 'palette'>;
  /** Part du masque final sur laquelle chaque filtre vote « métal » (%). */
  agreement: Record<string, number>;
  /** Objets écartés (présents dans la gomme, rejetés par les filtres). */
  rejectedObjects: number;
  /** Origine de la graine : masque IA, ou objet le plus « métal » de la gomme. */
  seed: 'ia' | 'gomme';
}

export interface FusionResult {
  mask: Uint8Array;
  texture: TextureCut | null;
  report: FilterReport;
}

type RGB = [number, number, number];

/** Composantes 4-connexes : étiquettes et listes de pixels. */
function components(mask: Uint8Array, w: number, h: number): { labels: Int32Array; parts: number[][]; border: boolean[] } {
  const labels = new Int32Array(w * h);
  const parts: number[][] = [[]];
  const border: boolean[] = [false];
  for (let s0 = 0; s0 < mask.length; s0++) {
    if (!mask[s0] || labels[s0]) continue;
    const id = parts.length;
    const q = [s0];
    labels[s0] = id;
    let b = false;
    for (let k = 0; k < q.length; k++) {
      const i = q[k], x = i % w, y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) b = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && mask[j] && !labels[j]) { labels[j] = id; q.push(j); }
      }
    }
    parts.push(q);
    border.push(b);
  }
  return { labels, parts, border };
}

/**
 * Objet le plus « métal » parmi ceux de la gomme : peu saturé (nickel, acier ; laiton modérément),
 * texturé (reflets, stries), allongé, assez grand. Les objets qui touchent le bord sont écartés.
 */
export function metalSeed(eraser: Uint8Array, channels: [Uint8Array, Uint8Array, Uint8Array], gray: Gray): { seed: Uint8Array; objects: number } {
  const { width: w, height: h, data: g } = gray;
  const [R, G, B] = channels;
  const { parts, border } = components(eraser, w, h);
  let best = -1, bestScore = -Infinity, objects = 0;
  const minArea = Math.max(150, w * h * 0.001);
  for (let id = 1; id < parts.length; id++) {
    const p = parts[id];
    if (border[id] || p.length < minArea) continue;
    objects++;
    let sat = 0, tex = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const i of p) {
      const mx = Math.max(R[i], G[i], B[i]), mn = Math.min(R[i], G[i], B[i]);
      sat += mx ? (mx - mn) / mx : 0;
      const x = i % w, y = (i - x) / w;
      if (x > 0 && x < w - 1) tex += Math.abs(g[i + 1] - g[i - 1]);
      if (y > 0 && y < h - 1) tex += Math.abs(g[i + w] - g[i - w]);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    sat /= p.length;
    tex /= p.length;
    const diag = Math.hypot(x1 - x0, y1 - y0);
    const elong = (diag * diag) / p.length; // > 2 : allongé
    // Métal : saturation faible (< 0,25 ; laiton jusqu'à ≈ 0,35), texture marquée, forme de clé allongée.
    const satScore = sat < 0.25 ? 1 : sat < 0.4 ? 0.5 : 0.15;
    const score = satScore * Math.log1p(tex) * Math.min(3, elong) * Math.sqrt(p.length);
    if (score > bestScore) { bestScore = score; best = id; }
  }
  const seed = new Uint8Array(w * h);
  if (best > 0) for (const i of parts[best]) seed[i] = 1;
  return { seed, objects };
}

/** Filtre palette : probabilité « couleur de la clé » contre couleurs du reste de la photo. */
export function paletteFilter(
  channels: [Uint8Array, Uint8Array, Uint8Array],
  seed: Uint8Array,
  w: number,
  h: number,
  objects?: Uint8Array | null,
): Float32Array | null {
  const [R, G, B] = channels;
  const n = w * h;
  const core = morph(seed, w, h, 2, false);
  const near = morph(seed, w, h, 6, true);
  // Reste = fond + AUTRES objets, palettes séparées : un petit objet coloré (bouchon) aurait sinon
  // trop peu de pixels pour avoir sa couleur dans la palette du fond.
  const keyPx: RGB[] = [], bgPx: RGB[] = [], objPx: RGB[] = [];
  for (let i = 0; i < n; i++) {
    if (core[i]) keyPx.push([R[i], G[i], B[i]]);
    else if (!near[i]) (objects?.[i] ? objPx : bgPx).push([R[i], G[i], B[i]]);
  }
  if (keyPx.length < 100 || bgPx.length + objPx.length < 100) return null;
  const K = kmeans(keyPx, 6).map((c) => c.c);
  const O = [...kmeans(bgPx, 6), ...(objPx.length >= 30 ? kmeans(objPx, 8) : [])].map((c) => c.c);
  const out = new Float32Array(n);
  const d2 = (c: RGB, i: number) => (R[i] - c[0]) ** 2 + (G[i] - c[1]) ** 2 + (B[i] - c[2]) ** 2;
  for (let i = 0; i < n; i++) {
    let dk = Infinity, dr = Infinity;
    for (const c of K) dk = Math.min(dk, d2(c, i));
    for (const c of O) dr = Math.min(dr, d2(c, i));
    const a = Math.sqrt(dk), b = Math.sqrt(dr);
    out[i] = a + b > 0 ? b / (a + b) : 0.5;
  }
  return out;
}

/**
 * Fusion des trois filtres.
 * @param eraser masque de la gomme de fond (bord exact, objets candidats)
 * @param ai masque IA à la taille de travail (rembg), ou null
 */
export function fuseFilters(
  channels: [Uint8Array, Uint8Array, Uint8Array],
  gray: Gray,
  bgAt: (x: number, y: number) => [number, number, number],
  eraser: Uint8Array,
  ai: Uint8Array | null,
  /** Garder la gomme au voisinage large du métal (suppression d'ombre désactivée : l'ombre reste). */
  keepNear = false,
  /** Descripteurs de texture déjà calculés pour cette photo (calcul paresseux, partagé). */
  getFeatures?: () => TextureFeatures,
): FusionResult {
  const { width: w, height: h } = gray;
  const n = w * h;
  const { seed: gommeSeed, objects } = metalSeed(eraser, channels, gray);
  const useAi = !!ai && ai.some(Boolean);
  // Avec un masque IA (rembg garde tous les objets saillants) : graine = son objet le plus « métal ».
  let seed = gommeSeed;
  if (useAi) {
    const s2 = metalSeed(ai!, channels, gray).seed;
    seed = s2.some(Boolean) ? s2 : ai!;
  }
  const tex = seed.some(Boolean) ? textureCut(channels, gray, bgAt, seed, getFeatures) : null;
  const objectsMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) objectsMask[i] = eraser[i] || (useAi && ai![i]) ? 1 : 0;
  const pal = seed.some(Boolean) ? paletteFilter(channels, seed, w, h, objectsMask) : null;
  const used: FilterReport['used'] = [];
  if (useAi) used.push('ia');
  if (tex) used.push('texture');
  if (pal) used.push('palette');
  if (!used.length) {
    return { mask: eraser, texture: null, report: { used, agreement: {}, rejectedObjects: 0, seed: useAi ? 'ia' : 'gomme' } };
  }
  // Probabilité fusionnée : moyenne des filtres disponibles.
  const prob = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    if (useAi) s += ai![i] ? 1 : 0;
    if (tex) s += 1 / (1 + Math.exp(-tex.score[i] / 4));
    if (pal) s += pal[i];
    prob[i] = s / used.length;
  }
  let fused: Uint8Array = new Uint8Array(n);
  for (let i = 0; i < n; i++) fused[i] = prob[i] > 0.5 ? 1 : 0;
  fused = morph(morph(fused, w, h, 2, true), w, h, 2, false);
  // Bord exact de la gomme : métal = (gomme ∩ fusion élargie) ∪ fusion rétrécie.
  const d = Math.max(6, Math.round(Math.min(w, h) * 0.012));
  const wide = morph(fused, w, h, keepNear ? 3 * d : d, true);
  const core = morph(fused, w, h, d, false);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = (eraser[i] && wide[i]) || core[i] ? 1 : 0;
  // Objets de la gomme entièrement écartés par les filtres.
  const { parts } = components(eraser, w, h);
  let rejected = 0;
  for (let id = 1; id < parts.length; id++) {
    const p = parts[id];
    if (p.length < 50) continue;
    let kept = 0;
    for (const i of p) kept += mask[i];
    if (kept < p.length * 0.2) rejected++;
  }
  // Accord de chaque filtre sur le masque final.
  const agreement: Record<string, number> = {};
  let total = 0, a = 0, t = 0, pp = 0;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    total++;
    if (useAi && ai![i]) a++;
    if (tex && tex.score[i] > 0) t++;
    if (pal && pal[i] > 0.5) pp++;
  }
  const pct = (v: number) => (total ? Math.round((v / total) * 1000) / 10 : 0);
  if (useAi) agreement.ia = pct(a);
  if (tex) agreement.texture = pct(t);
  if (pal) agreement.palette = pct(pp);
  void objects;
  return { mask, texture: tex, report: { used, agreement, rejectedObjects: rejected, seed: useAi ? 'ia' : 'gomme' } };
}
