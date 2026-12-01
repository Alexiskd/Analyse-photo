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
  /** Méthode retenue parmi les repérages candidats, et plausibilité (0..1) de chacun (indicateur de confiance). */
  methode: MethodeReperage;
  confiance: number;
  candidats: Array<{ methode: MethodeReperage; plausibilite: number }>;
  ms: number;
}

export type MethodeReperage = 'contours' | 'ecart-fond' | 'reunion';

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
  // 3 bis) Plusieurs repérages candidats, gardé le plus plausible pour une clé (pièce principale entière, allongée,
  // bien remplie, de taille raisonnable, loin du bord de la photo) :
  //  - « contours » : intérieur des contours forts (ci-dessus) ;
  //  - « ecart-fond » : écart de couleur au fond (plan ajusté sur les bords de la photo, seuil d'Otsu), fermé, rempli ;
  //  - « reunion » : réunion des deux (métal clair sur fond clair : contours ouverts, le fond « fuit » dans la clé).
  // Le masque par contours est gardé sauf si un autre est nettement plus plausible (+0,05).
  const [R, G, B] = workChannels(rgb, width, height, scale);
  const choix = choisirReperage(mask, R, G, B, w, h);
  mask = choix.mask;
  // 4) Outil ombre / clé : l'ombre portée (éclairage, orientation, prise de vue) collée à la clé est retirée.

  const om = separerOmbre(mask, R, G, B, mag, w, h, opts.ombre ?? OMBRE_OPTIONS);
  mask = om.mask;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    mask,
    width: w,
    height: h,
    scale,
    seuil: high,
    ombrePx: om.ombrePx,
    fond: om.fond,
    methode: choix.methode,
    confiance: choix.confiance,
    candidats: choix.candidats,
    ms: Math.round(t1 - t0),
  };
}

/** Remplit les trous d'un masque (tout ce qui n'est pas relié au bord de l'image par le fond). */
function remplir(m: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(m.length).fill(1);
  const pile: number[] = [];
  const g = (i: number) => {
    if (out[i] && !m[i]) (out[i] = 0), pile.push(i);
  };
  for (let x = 0; x < w; x++) g(x), g((h - 1) * w + x);
  for (let y = 0; y < h; y++) g(y * w), g(y * w + w - 1);
  while (pile.length) {
    const i = pile.pop()!;
    const x = i % w;
    if (x > 0) g(i - 1);
    if (x < w - 1) g(i + 1);
    if (i >= w) g(i - w);
    if (i < (h - 1) * w) g(i + w);
  }
  return out;
}

/**
 * Repérage par écart de couleur au fond : fond modélisé par un plan par canal ajusté sur les bords de la photo, seuil
 * d'Otsu (au moins 25) sur la distance au plan. null si le fond n'est pas uni (reflets, motifs : écart des bords au
 * plan ≥ 12), le repérage par couleur n'y est pas fiable.
 */
export function masqueEcartFond(R: Uint8Array, G: Uint8Array, B: Uint8Array, w: number, h: number): Uint8Array | null {
  const n = w * h;
  // Fond modélisé par un plan par canal (éclairage en dégradé) ajusté sur les bords de la photo.
  const pts: Array<[number, number, number, number, number]> = [];
  for (let x = 0; x < w; x += 2) for (const y of [0, 1, h - 2, h - 1]) pts.push([x, y, R[y * w + x], G[y * w + x], B[y * w + x]]);
  for (let y = 0; y < h; y += 2) for (const x of [0, 1, w - 2, w - 1]) pts.push([x, y, R[y * w + x], G[y * w + x], B[y * w + x]]);
  const plan = (k: number) => {
    // Moindres carrés v = a + b·x + c·y (équations normales 3 × 3).
    let n0 = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sv = 0, sxv = 0, syv = 0;
    for (const p of pts) {
      const [x, y] = [p[0] / w, p[1] / h], v = p[2 + k];
      n0++, (sx += x), (sy += y), (sxx += x * x), (syy += y * y), (sxy += x * y), (sv += v), (sxv += x * v), (syv += y * v);
    }
    const M = [[n0, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]], V = [sv, sxv, syv];
    const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det(M) || 1;
    const col = (c: number) => det(M.map((r, i) => r.map((x, j) => (j === c ? V[i] : x)))) / D;
    const [a, b, c] = [col(0), col(1), col(2)];
    return (x: number, y: number) => a + (b * x) / w + (c * y) / h;
  };
  const pr = plan(0), pg = plan(1), pb = plan(2);
  // Seulement sur un fond uni ou en dégradé régulier (écart des bords au plan < 12) : pas sur un fond à reflets.
  const ecarts = pts.map(([x, y, r, g, b]) => Math.hypot(r - pr(x, y), g - pg(x, y), b - pb(x, y))).sort((a, b) => a - b);
  if (ecarts[Math.floor(ecarts.length * 0.75)] > 12) return null;
  const hist = new Array(256).fill(0);
  const d = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = i % w, y = (i - x) / w;
    hist[(d[i] = Math.min(255, Math.round(Math.hypot(R[i] - pr(x, y), G[i] - pg(x, y), B[i] - pb(x, y)))))]++;
  }
  let somme = 0;
  for (let t = 0; t < 256; t++) somme += t * hist[t];
  let sB = 0, wB = 0, meilleur = 0, seuil = 30;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sB += t * hist[t];
    const v = wB * wF * (sB / wB - (somme - sB) / wF) ** 2;
    if (v > meilleur) (meilleur = v), (seuil = t);
  }
  seuil = Math.max(seuil, 25);
  const u = new Uint8Array(n);
  for (let i = 0; i < n; i++) u[i] = d[i] > seuil ? 1 : 0;
  return u;
}

/** Masque fermé (3 px) et rempli (trous intérieurs : reflets ; trou de porte-clés gardé s'il touche le fond). */
function fermerRemplir(m: Uint8Array, w: number, h: number): Uint8Array {
  return remplir(morpho(morpho(m, w, h, 3), w, h, -3), w, h);
}

/** Composantes 4-connexes d'un masque : étiquettes (1..k) et surfaces (index = étiquette). */
function composantes(m: Uint8Array, w: number, h: number): { lab: Int32Array; aires: number[] } {
  const n = w * h, lab = new Int32Array(n), aires = [0];
  for (let s0 = 0; s0 < n; s0++) {
    if (!m[s0] || lab[s0]) continue;
    const id = aires.length;
    let a = 0;
    const pile = [s0];
    lab[s0] = id;
    while (pile.length) {
      const i = pile.pop()!;
      a++;
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && m[j] && !lab[j]) (lab[j] = id), pile.push(j);
    }
    aires.push(a);
  }
  return { lab, aires };
}

const borne = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Plausibilité (0..1) qu'un masque soit une clé, d'après sa pièce principale :
 *  - entière : part de tout le masque couverte par la plus grande pièce (un repérage morcelé est peu plausible) ;
 *  - taille : entre 0,5 % et 60 % de la photo ;
 *  - allongée : rapport des axes principaux (une clé fait 3 à 8 fois sa largeur) ;
 *  - remplie : surface / rectangle orienté (lame + tête pleines ≈ 0,55 à 0,85 ; une forme creuse ou en étoile moins) ;
 *  - loin du bord : peu de pixels sur le bord de la photo (le fond qui entre dans le masque touche le bord).
 */
export function plausibiliteCle(m: Uint8Array, w: number, h: number): { score: number; details: Record<string, number> } {
  const n = w * h;
  const { lab, aires } = composantes(m, w, h);
  let id = 0, total = 0;
  for (let k = 1; k < aires.length; k++) (total += aires[k]), aires[k] > aires[id] && (id = k);
  if (!id) return { score: 0, details: {} };
  const aire = aires[id];
  // Axes principaux de la pièce (moments d'ordre 2).
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) if (lab[i] === id) (sx += i % w), (sy += (i / w) | 0);
  const cx = sx / aire, cy = sy / aire;
  let xx = 0, yy = 0, xy = 0, bord = 0, contour = 0;
  for (let i = 0; i < n; i++) {
    if (lab[i] !== id) continue;
    const x = i % w, y = (i / w) | 0, dx = x - cx, dy = y - cy;
    (xx += dx * dx), (yy += dy * dy), (xy += dx * dy);
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) bord++;
  }
  for (let x = 0; x < w; x++) contour += 2;
  for (let y = 0; y < h; y++) contour += 2;
  const th = 0.5 * Math.atan2(2 * xy, xx - yy), ux = Math.cos(th), uy = Math.sin(th);
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (let i = 0; i < n; i++) {
    if (lab[i] !== id) continue;
    const dx = (i % w) - cx, dy = ((i / w) | 0) - cy, a = dx * ux + dy * uy, b = -dx * uy + dy * ux;
    (a0 = Math.min(a0, a)), (a1 = Math.max(a1, a)), (b0 = Math.min(b0, b)), (b1 = Math.max(b1, b));
  }
  const L = a1 - a0 + 1, W = b1 - b0 + 1;
  const allong = Math.max(L, W) / Math.max(1, Math.min(L, W));
  const remp = aire / Math.max(1, L * W);
  const part = aire / n;
  const details = {
    entiere: aire / Math.max(1, total),
    taille: part < 0.005 ? part / 0.005 : part > 0.6 ? borne(1 - (part - 0.6) / 0.3) : 1,
    allongee: borne((allong - 1.5) / 2),
    remplie: remp >= 0.55 && remp <= 0.85 ? 1 : remp < 0.55 ? borne(remp / 0.55) ** 2 : borne(1 - (remp - 0.85) / 0.15),
    loinDuBord: borne(1 - (bord / contour) * 8),
  };
  const score = 0.3 * details.entiere + 0.15 * details.taille + 0.25 * details.allongee + 0.15 * details.remplie + 0.15 * details.loinDuBord;
  for (const k of Object.keys(details) as Array<keyof typeof details>) details[k] = Math.round(details[k] * 1000) / 1000;
  return { score: Math.round(score * 1000) / 1000, details };
}

/**
 * Choix du repérage : masque par contours, par écart au fond, ou leur réunion, d'après leur plausibilité pour une clé.
 * Le masque par contours reste le choix par défaut ; un autre n'est retenu que s'il est plus plausible d'au moins 0,05.
 */
export function choisirReperage(
  contours: Uint8Array,
  R: Uint8Array,
  G: Uint8Array,
  B: Uint8Array,
  w: number,
  h: number,
): { mask: Uint8Array; methode: MethodeReperage; confiance: number; candidats: Array<{ methode: MethodeReperage; plausibilite: number }> } {
  const cands: Array<{ methode: MethodeReperage; mask: Uint8Array; plausibilite: number }> = [{ methode: 'contours', mask: contours, plausibilite: plausibiliteCle(contours, w, h).score }];
  const ecart = masqueEcartFond(R, G, B, w, h);
  if (ecart) {
    const seul = fermerRemplir(ecart, w, h);
    cands.push({ methode: 'ecart-fond', mask: seul, plausibilite: plausibiliteCle(seul, w, h).score });
    const u = new Uint8Array(w * h);
    for (let i = 0; i < u.length; i++) u[i] = contours[i] || ecart[i] ? 1 : 0;
    const reunion = fermerRemplir(u, w, h);
    cands.push({ methode: 'reunion', mask: reunion, plausibilite: plausibiliteCle(reunion, w, h).score });
  }
  let best = cands[0];
  for (const c of cands.slice(1)) if (c.plausibilite > best.plausibilite + (best === cands[0] ? 0.05 : 0)) best = c;
  return { mask: best.mask, methode: best.methode, confiance: best.plausibilite, candidats: cands.map(({ methode, plausibilite }) => ({ methode, plausibilite })) };
}
