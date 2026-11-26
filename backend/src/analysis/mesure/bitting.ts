/**
 * Code de taille d'une clé plate, sans IA : profil de hauteur de la lame mesuré sur la segmentation,
 * dans le repère X,Y de la clé (X le long du dos de la lame, Y du dos vers les entailles).
 * Chaque creux du profil est une coupe ; sa profondeur = hauteur nominale de lame − hauteur au fond.
 * Les profondeurs sont ramenées à des niveaux par le pas de profondeur du fabricant (catalogue ou saisi),
 * sinon par un pas estimé à partir des profondeurs mesurées (niveaux alors relatifs).
 */
import { Point } from '../analysis.types';
import { Segmentation, keyFrame } from './segmentation';
import { Gray } from './vision';

export type StepSource = 'catalogue' | 'client' | 'estime';

export interface BittingOptions {
  /** Échelle (mm par pixel de la photo originale) ; sans elle, résultats en pixels seulement. */
  mmPerPx?: number | null;
  /** Pas de profondeur du fabricant (mm) entre deux niveaux. */
  depthStepMm?: number;
  /** Origine du pas fourni : catalogue (cotes de l'ébauche) ou client (saisi). */
  depthStepSource?: 'catalogue' | 'client';
}

export interface BittingCut {
  /** Numéro de la coupe, de l'épaulement vers la pointe (1 = côté tête). */
  index: number;
  /** Position le long de X depuis l'épaulement, en pixels de la photo originale. */
  xPx: number;
  depthPx: number;
  /** Fond de la coupe, en pixels de la photo originale. */
  point: Point;
  xUm: number | null;
  depthUm: number | null;
  level: number;
  /** Écart entre la profondeur mesurée et celle du niveau retenu (µm, ou px sans échelle). */
  deviation: number;
  /** Écart > 25 % du pas : coupe à vérifier. */
  doubtful: boolean;
}

export interface Bitting {
  /** Code de taille, de l'épaulement vers la pointe (« 35241 », ou « 3-5-12-… » si un niveau dépasse 9). */
  code: string;
  cuts: BittingCut[];
  unit: 'um' | 'px';
  bladeHeightPx: number;
  bladeHeightUm: number | null;
  stepPx: number;
  stepUm: number | null;
  stepSource: StepSource;
  /** Niveaux absolus (pas du fabricant, niveau 0 = lame non taillée) ou relatifs (1 = coupe la moins profonde). */
  levels: 'absolus' | 'relatifs';
  /** Confiance 0 → 1 (régularité des profondeurs par rapport au pas). */
  confidence: number;
  message: string;
  /**
   * Courbe de hauteur de la lame (bord des entailles), de l'épaulement vers la pointe, en pixels de la photo
   * originale : superposée à la photo dans la visionneuse. Au plus ~400 points.
   */
  profile: Point[];
}

/** Courbe de hauteur → points de la photo originale (sous-échantillonnée à ≤ 400 points). */
export function profilePoints(heights: Float64Array, start: number, frame: NonNullable<ReturnType<typeof keyFrame>>, scale: number, max = 400): Point[] {
  const [ux, uy] = frame.u;
  const [nx, ny] = frame.n;
  const stride = Math.max(1, Math.ceil(heights.length / max));
  const out: Point[] = [];
  for (let i = 0; i < heights.length; i += stride) {
    const s = (i + start) / scale;
    const t = heights[i] / scale;
    out.push([round(frame.origin[0] + s * ux + t * nx), round(frame.origin[1] + s * uy + t * ny)]);
  }
  const last = heights.length - 1;
  if (last % stride) {
    const s = (last + start) / scale;
    const t = heights[last] / scale;
    out.push([round(frame.origin[0] + s * ux + t * nx), round(frame.origin[1] + s * uy + t * ny)]);
  }
  return out;
}

const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const percentile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))];
};

/** Profil de hauteur de la lame : pour chaque position le long de X (px de travail), Y maximal de la clé. */
export function bladeProfile(seg: Segmentation): { heights: Float64Array; start: number; frame: NonNullable<ReturnType<typeof keyFrame>> } | null {
  const frame = keyFrame(seg);
  if (!frame) return null;
  const { width: w, height: h, labels, scale } = seg;
  const [ux, uy] = frame.u;
  const [nx, ny] = frame.n;
  const ox = frame.origin[0] * scale;
  const oy = frame.origin[1] * scale;
  const start = 0;
  const end = Math.floor(frame.xMax * scale);
  if (end - start < 10) return null;
  const heights = new Float64Array(end - start + 1).fill(-Infinity);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== frame.componentId) continue;
      const dx = x - ox;
      const dy = y - oy;
      const s = Math.round(dx * ux + dy * uy);
      if (s < start || s > end) continue;
      const t = dx * nx + dy * ny;
      if (t > heights[s - start]) heights[s - start] = t;
    }
  }
  // Trous éventuels (colonnes vides) : valeur voisine ; puis médiane glissante sur 3.
  for (let i = 0; i < heights.length; i++) if (!Number.isFinite(heights[i])) heights[i] = i ? heights[i - 1] : 0;
  const out = new Float64Array(heights.length);
  for (let i = 0; i < heights.length; i++) {
    out[i] = median([heights[Math.max(0, i - 1)], heights[i], heights[Math.min(heights.length - 1, i + 1)]]);
  }
  return { heights: out, start, frame };
}

/** Droite h = p·s + q ajustée (moindres carrés) sur les positions [i0, i1] dont la hauteur est dans la bande. */
function fitFlank(h: Float64Array, i0: number, i1: number, bandLo: number, bandHi: number): [number, number] | null {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let k = i0; k <= i1; k++) {
    if (h[k] < bandLo || h[k] > bandHi) continue;
    n++; sx += k; sy += h[k]; sxx += k * k; sxy += k * h[k];
  }
  const den = n * sxx - sx * sx;
  if (n < 3 || !den) return null;
  const p = (n * sxy - sx * sy) / den;
  return [p, (sy - p * sx) / n];
}

/** Pointe d'un V : intersection des flancs gauche (descendant) et droit (montant), sur 30–85 % de la profondeur. */
function flankApex(h: Float64Array, a: number, b: number, lo: number, hi: number, min: number, nominal: number): { s: number; t: number } | null {
  const d = nominal - min;
  const bandLo = min + 0.3 * d;
  const bandHi = min + 0.85 * d;
  const pad = Math.ceil(d * 2);
  const left = fitFlank(h, Math.max(0, a - pad), lo, bandLo, bandHi);
  const right = fitFlank(h, hi, Math.min(h.length - 1, b + pad), bandLo, bandHi);
  if (!left || !right || left[0] >= -0.05 || right[0] <= 0.05) return null;
  const s = (right[1] - left[1]) / (left[0] - right[0]);
  return { s, t: left[0] * s + left[1] };
}

/** Pas estimé : écart le plus petit entre groupes de profondeurs nettement distincts. */
function estimateStep(depths: number[], tol: number): number {
  const s = [...depths].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const d of s) {
    const g = groups[groups.length - 1];
    if (g && d - g[g.length - 1] <= tol) g.push(d);
    else groups.push([d]);
  }
  const centers = groups.map((g) => g.reduce((a, b) => a + b, 0) / g.length);
  let step = Infinity;
  for (let i = 1; i < centers.length; i++) step = Math.min(step, centers[i] - centers[i - 1]);
  return Number.isFinite(step) ? step : Math.max(tol, centers[0] ?? tol);
}

/**
 * Affinage du profil sur la photo en niveaux de gris (pleine résolution) : le détourage comble le fond
 * des entailles étroites. Pour chaque position, on descend le long de Y depuis le bord détouré jusqu'à
 * la transition fond → métal (mi-chemin entre les deux niveaux de gris), avec interpolation sous-pixel.
 */
export function refineProfile(heights: Float64Array, start: number, frame: NonNullable<ReturnType<typeof keyFrame>>, seg: Segmentation, gray: Gray): Float64Array {
  const scale = seg.scale;
  const closeR = Math.max(2, Math.round(Math.min(seg.width, seg.height) * 0.004));
  const [ux, uy] = frame.u;
  const [nx, ny] = frame.n;
  const [ox, oy] = frame.origin;
  const { width: W, height: H, data } = gray;
  const at = (sv: number, tv: number) => {
    const x = ox + sv * ux + tv * nx;
    const y = oy + sv * uy + tv * ny;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= H) return NaN;
    const fx = x - x0, fy = y - y0;
    const i = y0 * W + x0;
    return (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + W] * (1 - fx) + data[i + W + 1] * fx) * fy;
  };
  const off = Math.max(3, 2 / scale);
  const reach = (2 * closeR + 4) / scale;
  const out = Float64Array.from(heights);
  for (let i = 0; i < heights.length; i++) {
    const sv = (i + start) / scale;
    const t0 = heights[i] / scale;
    const bg = median([at(sv, t0 + off), at(sv, t0 + off + 1), at(sv, t0 + off + 2)].filter(Number.isFinite));
    const metal = median([at(sv, t0 - reach - off), at(sv, t0 - reach - off - 1), at(sv, t0 - reach - off - 2)].filter(Number.isFinite));
    if (!Number.isFinite(bg) || !Number.isFinite(metal) || Math.abs(bg - metal) < 20) continue;
    const mid = (bg + metal) / 2;
    const side = (v: number) => (bg > metal ? v < mid : v > mid);
    let prevT = t0 + off;
    let prevV = at(sv, prevT);
    for (let t = prevT - 0.5; t >= t0 - reach; t -= 0.5) {
      const v = at(sv, t);
      if (!Number.isFinite(v)) break;
      if (side(v)) {
        const f = prevV === v ? 0 : (prevV - mid) / (prevV - v);
        out[i] = (prevT - f * (prevT - t)) * scale;
        break;
      }
      prevT = t;
      prevV = v;
    }
  }
  return out;
}

export function readBitting(seg: Segmentation, opts: BittingOptions = {}, gray?: Gray): Bitting | null {
  const prof = bladeProfile(seg);
  if (!prof) return null;
  const { start, frame } = prof;
  const heights = gray ? refineProfile(prof.heights, start, frame, seg, gray) : prof.heights;
  const scale = seg.scale;
  const profile = profilePoints(heights, start, frame, scale);
  const mm = opts.mmPerPx && Number.isFinite(opts.mmPerPx) && opts.mmPerPx > 0 ? opts.mmPerPx : null;
  const n = heights.length;
  // Zone utile : après l'épaulement (2 %), avant le biseau de la pointe (8 %).
  const from = Math.floor(n * 0.02);
  const to = Math.ceil(n * 0.92);
  const zone = Array.from(heights.subarray(from, to));
  if (zone.length < 10) return null;
  const nominal = percentile(zone, 0.9);
  if (nominal <= 2) return null;
  const thr = Math.max(2, nominal * 0.04);
  // Même rayon que la fermeture de segment() (px de travail).
  const closeR = Math.max(2, Math.round(Math.min(seg.width, seg.height) * 0.004));

  // Creux : suites de positions sous (nominal − seuil), fermées des deux côtés.
  type Valley = { s: number; t: number };
  const valleys: Valley[] = [];
  let i = from;
  while (i < to) {
    if (heights[i] >= nominal - thr) { i++; continue; }
    const a = i;
    while (i < to && heights[i] < nominal - thr) i++;
    const b = i - 1;
    if (a === from || i >= to || b - a < 1) continue; // ouvert (épaulement / pointe) ou trop étroit
    let min = Infinity;
    for (let k = a; k <= b; k++) min = Math.min(min, heights[k]);
    // Fond plat : centre du palier au minimum (± 1 px).
    let sum = 0, cnt = 0, lo = b, hi = a;
    for (let k = a; k <= b; k++) if (heights[k] <= min + 1) { sum += k; cnt++; lo = Math.min(lo, k); hi = Math.max(hi, k); }
    let s = sum / cnt;
    let t = min;
    // Coupe en V : la fermeture morphologique du détourage (rayon r) comble la pointe du V sur ~2r+1 px ;
    // on retrouve la pointe à l'intersection des deux flancs. Palier plus large : vrai fond plat, gardé.
    if (!gray && hi - lo <= 2 * closeR + 3) {
      const v = flankApex(heights, a, b, lo, hi, min, nominal);
      if (v && v.t < min && v.t > min - (2 * closeR + 2) && v.s > a && v.s < b) ({ s, t } = v);
    }
    valleys.push({ s: s + start, t });
  }
  if (!valleys.length) {
    return {
      code: '', cuts: [], unit: mm ? 'um' : 'px', bladeHeightPx: nominal / scale, bladeHeightUm: mm ? (nominal / scale) * mm * 1000 : null,
      stepPx: 0, stepUm: null, stepSource: 'estime', levels: 'relatifs', confidence: 0,
      message: 'Aucune coupe détectée sur la lame (clé non taillée, ou contour des entailles non visible).',
      profile,
    };
  }

  // Valeurs en pixels de la photo originale.
  const depthsPx = valleys.map((v) => (nominal - v.t) / scale);
  const given = opts.depthStepMm && mm && opts.depthStepMm > 0.05 && opts.depthStepMm < 2 ? opts.depthStepMm / mm : null;
  const stepSource: StepSource = given ? (opts.depthStepSource ?? 'client') : 'estime';
  const tolPx = Math.max(1.5 / scale, (nominal / scale) * 0.04);
  const stepPx = given ?? estimateStep(depthsPx, tolPx);
  const dMin = Math.min(...depthsPx);
  const levelOf = (d: number) => (given ? Math.round(d / stepPx) : Math.round((d - dMin) / stepPx) + 1);
  const expected = (lv: number) => (given ? lv * stepPx : dMin + (lv - 1) * stepPx);
  const toUnit = (px: number) => (mm ? px * mm * 1000 : px);

  const [ux, uy] = frame.u;
  const [nx, ny] = frame.n;
  const cuts: BittingCut[] = valleys.map((v, k) => {
    const d = depthsPx[k];
    const level = levelOf(d);
    const dev = d - expected(level);
    const sOrig = v.s / scale;
    const tOrig = v.t / scale;
    return {
      index: k + 1,
      xPx: round(sOrig),
      depthPx: round(d),
      point: [round(frame.origin[0] + sOrig * ux + tOrig * nx), round(frame.origin[1] + sOrig * uy + tOrig * ny)],
      xUm: mm ? Math.round(sOrig * mm * 1000) : null,
      depthUm: mm ? Math.round(d * mm * 1000) : null,
      level,
      deviation: Math.round(toUnit(dev) * 10) / 10,
      doubtful: Math.abs(dev) > 0.25 * stepPx,
    };
  });

  const meanDev = cuts.reduce((a, c, k) => a + Math.abs(depthsPx[k] - expected(c.level)) / stepPx, 0) / cuts.length;
  const countFactor = Math.min(1, cuts.length / 4);
  const confidence = Math.round(Math.max(0, Math.min(1, (1 - 2 * meanDev) * countFactor * (stepSource === 'estime' ? 0.8 : 1))) * 100) / 100;
  const code = cuts.some((c) => c.level > 9 || c.level < 0) ? cuts.map((c) => c.level).join('-') : cuts.map((c) => c.level).join('');
  const doubtful = cuts.filter((c) => c.doubtful).length;
  const stepTxt = mm ? `${(stepPx * mm).toFixed(3).replace('.', ',')} mm` : `${stepPx.toFixed(1)} px`;
  const message =
    `${cuts.length} coupe${cuts.length > 1 ? 's' : ''} lue${cuts.length > 1 ? 's' : ''} de l'épaulement vers la pointe ; ` +
    (stepSource === 'estime'
      ? `pas de profondeur estimé (${stepTxt}), niveaux relatifs (1 = coupe la moins profonde).`
      : `pas du fabricant (${stepSource === 'catalogue' ? 'catalogue' : 'saisi'}) : ${stepTxt}, niveau 0 = lame non taillée.`) +
    (doubtful ? ` ${doubtful} coupe${doubtful > 1 ? 's' : ''} à vérifier.` : '') +
    (mm ? '' : ' Sans échelle : valeurs en pixels.');

  return {
    code,
    cuts,
    unit: mm ? 'um' : 'px',
    bladeHeightPx: round(nominal / scale),
    bladeHeightUm: mm ? Math.round((nominal / scale) * mm * 1000) : null,
    stepPx: round(stepPx),
    stepUm: mm ? Math.round(stepPx * mm * 1000) : null,
    stepSource,
    levels: given ? 'absolus' : 'relatifs',
    confidence,
    message,
    profile,
  };
}

const round = (v: number) => Math.round(v * 10) / 10;
