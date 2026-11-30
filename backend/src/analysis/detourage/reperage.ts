/**
 * Repérage de la clé, sans détourage : la clé est seulement localisée sur la photo (pas de gomme de fond, pas de
 * affinage du bord). Contours forts de la photo (Canny après deux médians, seuil relatif au
 * gradient), fermés par une dilatation ; le fond est ce qui est relié au bord de la photo sans franchir un contour,
 * la clé l'intérieur (reflets compris). L'ombre portée collée à la clé est ensuite séparée du métal (ombre-cle.ts).
 */
import { canny, medianBlur5, resizeArea, rgbToGray, sobel } from '../mesure/vision';
import { workChannels } from '../mesure/segmentation';
import { OMBRE_OPTIONS, OmbreOptions, separerOmbre } from './ombre-cle';

export const REPERAGE_EDGE = 1200;

/** Affinage appris dans cleservia (perceptrons « reperage/seuil » et « ombre/sensibilite »). */
export interface ReperageOptions {
  /** Facteur appliqué au seuil des contours (1 = inchangé). */
  seuilFacteur?: number;
  /** Seuils de l'outil ombre / clé. */
  ombre?: OmbreOptions;
}

/** Options du repérage d'après les termes appris (0 = outil inchangé). */
export function reperageOptions(seuilLog = 0, ombreDecalage = 0): ReperageOptions {
  const lum: [number, number] = [OMBRE_OPTIONS.lum[0], Math.max(0.8, Math.min(0.99, OMBRE_OPTIONS.lum[1] + ombreDecalage))];
  return { seuilFacteur: Math.exp(Math.max(-0.7, Math.min(0.7, seuilLog))), ombre: { ...OMBRE_OPTIONS, lum } };
}

export interface Reperage {
  /** Masque binaire (1 = clé) à la taille de travail. */
  mask: Uint8Array;
  width: number;
  height: number;
  scale: number;
  /** Seuil fort du gradient (contours). */
  seuil: number;
  /** Ombre portée séparée de la clé (pixels de travail retirés) et couleur du fond voisin. */
  ombrePx: number;
  fond: [number, number, number];
  ms: number;
}

/** Dilatation (r > 0) ou érosion (r < 0) d'un masque binaire, voisinage carré. */
function morpho(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const k = Math.abs(r), on = r > 0 ? 1 : 0;
  // Passe horizontale puis verticale (carré séparable).
  const pass = (src: Uint8Array, horiz: boolean) => {
    const out = new Uint8Array(src.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = on ? 0 : 1;
        for (let d = -k; d <= k; d++) {
          const xx = horiz ? x + d : x, yy = horiz ? y : y + d;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const s = src[yy * w + xx];
          if (on ? s : !s) {
            v = on;
            break;
          }
        }
        out[y * w + x] = v;
      }
    return out;
  };
  return pass(pass(m, true), false);
}

export function reperageCle(rgb: Uint8Array, width: number, height: number, opts: ReperageOptions = {}): Reperage {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const scale = Math.min(1, REPERAGE_EDGE / Math.max(width, height));
  const g0 = resizeArea(rgbToGray(rgb, width, height), scale);
  const { width: w, height: h } = g0;
  const n = w * h;
  // 1) Contours de la clé : grain du fond adouci (deux médians 5×5), gradient de Sobel, seuils relatifs (Canny).
  const g = medianBlur5(medianBlur5(g0));
  const grad = sobel(g);
  const mag = new Int32Array(n);
  for (let i = 0; i < n; i++) mag[i] = Math.abs(grad.dx[i]) + Math.abs(grad.dy[i]);
  const tri = Int32Array.from(mag).sort();
  const k = Number.isFinite(opts.seuilFacteur) && opts.seuilFacteur! > 0 ? opts.seuilFacteur! : 1;
  const high = Math.max(60 * Math.min(1, k), tri[Math.floor(n * 0.97)] * k);
  const edges = canny(g, high / 2, high, grad);
  // 2) Contours fermés (dilatation 2 px), fond = ce qui est relié au bord de la photo sans franchir un contour.
  const mur = morpho(edges, w, h, 3);
  const fond = new Uint8Array(n);
  const pile: number[] = [];
  const graine = (i: number) => {
    if (!fond[i] && !mur[i]) (fond[i] = 1), pile.push(i);
  };
  for (let x = 0; x < w; x++) graine(x), graine((h - 1) * w + x);
  for (let y = 0; y < h; y++) graine(y * w), graine(y * w + w - 1);
  while (pile.length) {
    const i = pile.pop()!;
    const x = i % w, y = (i / w) | 0;
    if (x > 0) graine(i - 1);
    if (x < w - 1) graine(i + 1);
    if (y > 0) graine(i - w);
    if (y < h - 1) graine(i + w);
  }
  // 3) Clé = intérieur des contours (reflets compris), ramenée de la dilatation.
  let mask: Uint8Array = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = fond[i] ? 0 : 1;
  mask = morpho(mask, w, h, -3);
  // 4) Outil ombre / clé : l'ombre portée (éclairage, orientation, prise de vue) collée à la clé est retirée.
  const [R, G, B] = workChannels(rgb, width, height, scale);
  const om = separerOmbre(mask, R, G, B, mag, w, h, opts.ombre ?? OMBRE_OPTIONS);
  mask = om.mask;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { mask, width: w, height: h, scale, seuil: high, ombrePx: om.ombrePx, fond: om.fond, ms: Math.round(t1 - t0) };
}
