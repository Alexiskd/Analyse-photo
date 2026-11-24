/**
 * Palette couleur de la photo détourée : teintes de la clé, de son ombre portée et du fond,
 * et booléen « ombre présente ». Sans IA : k-moyennes déterministes à la taille de travail.
 *
 * Ombre = pixels hors de la clé, dans une bande étroite autour d'elle (≤ 3 % de l'image), plus sombres
 * que le fond local (×0,25 à ×0,93) et de même teinte (écart de chromaticité < 0,06), plus l'ombre
 * à bord net retirée du détourage (segmentation.shadowMask).
 */
import { Segmentation, boxSum, workChannels } from './segmentation';

export interface Swatch {
  hex: string;
  rgb: [number, number, number];
  /** Part de la zone (%). */
  part: number;
  /** Luminosité rapportée au fond moyen (1 = fond). */
  ratio: number;
  /** Chromaticité r, g, b (somme = 1). */
  chroma: [number, number, number];
}

export interface Palette {
  cle: Swatch[];
  ombre: Swatch[];
  fond: Swatch[];
  fondMoyen: string;
  /** Booléen : une ombre portée est présente autour de la clé. */
  ombrePresente: boolean;
  /** Booléen : l'ombre (bord net) a été retirée du détourage. */
  ombreSupprimee: boolean;
  /** Part de la bande autour de la clé couverte par l'ombre (%). */
  ombrePart: number;
  message: string;
  /** Découpage par trois filtres (IA, texture, palette). */
  filtres?: { used: string[]; agreement: Record<string, number>; rejectedObjects: number; seed: string };
}

type RGB = [number, number, number];

const hex = (c: RGB) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

/** k-moyennes déterministes (centres initiaux aux quantiles de luminosité), échantillon ≤ 20 000 px. */
export function kmeans(px: RGB[], k: number, iterations = 20): Array<{ c: RGB; n: number }> {
  if (!px.length) return [];
  const step = Math.max(1, Math.floor(px.length / 20000));
  const X = px.filter((_, i) => i % step === 0);
  const lum = (p: RGB) => p[0] + p[1] + p[2];
  const sorted = [...X].sort((a, b) => lum(a) - lum(b));
  k = Math.min(k, X.length);
  let C: RGB[] = Array.from({ length: k }, (_, j) => [...sorted[Math.floor(((j + 0.5) / k) * (sorted.length - 1))]] as RGB);
  const lab = new Int32Array(X.length);
  for (let it = 0; it < iterations; it++) {
    const sum = C.map(() => [0, 0, 0, 0]);
    X.forEach((p, i) => {
      let best = 0, bd = Infinity;
      C.forEach((c, j) => {
        const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
        if (d < bd) { bd = d; best = j; }
      });
      lab[i] = best;
      const s = sum[best];
      s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
    });
    C = C.map((c, j) => (sum[j][3] ? [sum[j][0] / sum[j][3], sum[j][1] / sum[j][3], sum[j][2] / sum[j][3]] : c));
  }
  const n = C.map(() => 0);
  for (let i = 0; i < X.length; i++) n[lab[i]]++;
  return C.map((c, j) => ({ c, n: n[j] / X.length })).filter((v) => v.n > 0).sort((a, b) => lum(b.c) - lum(a.c));
}

function swatches(px: RGB[], k: number, bgLum: number): Swatch[] {
  return kmeans(px, k).map(({ c, n }) => {
    const s = c[0] + c[1] + c[2] || 1;
    return {
      hex: hex(c),
      rgb: c.map(Math.round) as RGB,
      part: Math.round(n * 1000) / 10,
      ratio: Math.round(((c[0] + c[1] + c[2]) / 3 / bgLum) * 100) / 100,
      chroma: c.map((v) => Math.round((v / s) * 1000) / 1000) as RGB,
    };
  });
}

export function colorPalette(rgb: Uint8Array, width: number, height: number, seg: Segmentation): Palette {
  const { width: w, height: h, scale, labels } = seg;
  const n = w * h;
  const [R, G, B] = workChannels(rgb, width, height, scale);
  const key = new Uint8Array(n);
  for (let i = 0; i < n; i++) key[i] = labels[i] > 0 ? 1 : 0;
  // Distance (4-connexité) de chaque pixel hors clé à la clé.
  const dist = new Int32Array(n).fill(-1);
  const q: number[] = [];
  for (let i = 0; i < n; i++) if (key[i]) { dist[i] = 0; q.push(i); }
  const ringR = Math.max(6, Math.round(Math.min(w, h) * 0.03));
  for (let k = 0; k < q.length; k++) {
    const i = q[k];
    if (dist[i] >= ringR * 3) continue;
    const x = i % w;
    for (const o of [-1, 1, -w, w]) {
      const j = i + o;
      if (j < 0 || j >= n || dist[j] >= 0 || Math.abs((j % w) - x) > 1) continue;
      dist[j] = dist[i] + 1;
      q.push(j);
    }
  }
  // Fond local : moyenne des pixels loin de la clé (au-delà de la bande), fenêtre large.
  const rb = Math.max(8, Math.round(Math.min(w, h) * 0.06));
  const one = new Float64Array(n), sr = new Float64Array(n), sg = new Float64Array(n), sb = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (key[i] || (dist[i] >= 0 && dist[i] <= ringR)) continue;
    one[i] = 1; sr[i] = R[i]; sg[i] = G[i]; sb[i] = B[i];
  }
  const cnt = boxSum(one, w, h, rb), br = boxSum(sr, w, h, rb), bgc = boxSum(sg, w, h, rb), bb = boxSum(sb, w, h, rb);

  const keyPx: RGB[] = [], shadowPx: RGB[] = [], bgPx: RGB[] = [];
  let ring = 0, bgSum = 0, bgN = 0;
  const bgMean: RGB = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const p: RGB = [R[i], G[i], B[i]];
    if (key[i]) { keyPx.push(p); continue; }
    const inRing = dist[i] >= 2 && dist[i] <= ringR;
    const peeled = !!seg.shadowMask?.[i];
    if (!inRing && !peeled) {
      if (dist[i] < 0 || dist[i] > ringR) {
        bgPx.push(p);
        bgMean[0] += p[0]; bgMean[1] += p[1]; bgMean[2] += p[2];
        bgSum += (p[0] + p[1] + p[2]) / 3; bgN++;
      }
      continue;
    }
    if (inRing) ring++;
    const k = cnt[i];
    if (k < 20) continue;
    const bg: RGB = [br[i] / k, bgc[i] / k, bb[i] / k];
    const ratio = (p[0] + p[1] + p[2]) / Math.max(1, bg[0] + bg[1] + bg[2]);
    const s = p[0] + p[1] + p[2] + 1, sbg = bg[0] + bg[1] + bg[2] + 1;
    const dc = Math.abs(p[0] / s - bg[0] / sbg) + Math.abs(p[1] / s - bg[1] / sbg) + Math.abs(p[2] / s - bg[2] / sbg);
    if (peeled || (ratio >= 0.25 && ratio <= 0.93 && dc < 0.06)) shadowPx.push(p);
  }
  const bgLum = bgN ? bgSum / bgN : 255;
  const shadowShare = ring ? shadowPx.length / ring : 0;
  const present = !!seg.shadow?.present || (shadowPx.length >= 100 && shadowShare >= 0.04);
  const removed = !!seg.shadow?.removed;
  if (bgN) for (let c = 0; c < 3; c++) bgMean[c] /= bgN;
  return {
    cle: swatches(keyPx, 6, bgLum),
    ombre: present ? swatches(shadowPx, 3, bgLum) : [],
    fond: swatches(bgPx, 3, bgLum),
    fondMoyen: hex(bgMean),
    ombrePresente: present,
    ombreSupprimee: removed,
    ombrePart: Math.round(shadowShare * 1000) / 10,
    filtres: seg.filters,
    message: present
      ? removed
        ? 'Ombre portée à bord net détectée et retirée du détourage.'
        : seg.shadow?.present
          ? 'Ombre portée à bord net détectée, conservée (suppression désactivée).'
          : 'Ombre portée douce détectée autour de la clé ; déjà hors du détourage.'
      : 'Aucune ombre portée détectée.',
  };
}
