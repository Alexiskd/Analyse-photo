/**
 * Détourage de la clé (suppression du fond) et accrochage des repères au contour, sans IA.
 * Le fond (papier, table) est modélisé localement ; tout ce qui s'en écarte nettement est du métal.
 */
import { Gray, canny, medianBlur5, resizeArea, resizeAreaStrided, rgbToGray, sobel } from './vision';
import { Point } from './analysis.types';
import { EraserResult, eraseBackground, morph } from './bg-eraser';
import { fuseFilters, FilterReport } from './filters';
import { TextureFeatures, textureFeatures } from './texture';
import { textureRemovalMask } from './texture-filter';

export interface Component {
  id: number;
  area: number;
  /** Centre et axe principal (direction de la lame) en pixels de travail. */
  cx: number;
  cy: number;
  ux: number;
  uy: number;
  extent: number;
  /** Point du bord rectiligne (dos de la lame) s'il a été trouvé, sinon null. */
  edge: Point | null;
}

export interface Segmentation {
  width: number;
  height: number;
  /** Rapport taille de travail / taille originale (≤ 1). */
  scale: number;
  /** 0 = fond, sinon numéro de composante (objet). */
  labels: Int32Array;
  components: Component[];
  /** Ombre portée détectée dans le détourage (bord net) : présence et retrait. */
  shadow?: ShadowInfo;
  /** Pixels d'ombre (taille de travail) détectés dans le détourage ; retirés si shadow.removed. */
  shadowMask?: Uint8Array;
  /** Moteur de texture : utilisé ou non, séparation métal / fond, descripteurs discriminants. */
  texture?: { used: boolean; separation: number; discriminants: Array<[string, number]> };
  /** Trois filtres (IA, texture, palette) : filtres utilisés, accord, objets écartés. */
  filters?: FilterReport;
  /** Textures supprimées par l'utilisateur : nombre de filtres, surface retirée (pixels de la photo). */
  removedTextures?: { count: number; areaPx: number };
}

export interface ShadowInfo {
  /** Ombre à bord net trouvée dans le détourage. */
  present: boolean;
  /** Ombre retirée du détourage (option removeShadow, vraie par défaut). */
  removed: boolean;
  /** Surface de l'ombre trouvée, en pixels de la photo originale. */
  areaPx: number;
}

export interface SegmentOptions {
  /** Retirer l'ombre portée si elle est présente (défaut : true). */
  removeShadow?: boolean;
  /** Filtre IA : masque (0/1) à la taille de travail (rembg). */
  aiMask?: Uint8Array | null;
  /** Textures à supprimer : points choisis par l'utilisateur (coordonnées de la photo). */
  removeTextures?: Array<[number, number]>;
  /** Calculs de travail déjà faits pour cette photo (réutilisés : pas de nouveau calcul du fond). */
  work?: Work;
}

/** Image de travail : échelle, niveaux de gris, canaux R, G, B et gomme de fond (calculés une fois par photo). */
export interface Work {
  scale: number;
  gray: Gray;
  channels: [Uint8Array, Uint8Array, Uint8Array];
  er: EraserResult;
  /** Descripteurs de texture (calcul paresseux ; gardés seulement pour la photo en cours, ~17 Mo). */
  features?: TextureFeatures;
}

/** Calculs de travail d'une photo : réduction à WORK_EDGE, canaux et gomme de fond. */
export function prepareWork(rgb: Uint8Array, width: number, height: number): Work {
  const scale = Math.min(1, WORK_EDGE / Math.max(width, height));
  const gray = resizeArea(grayOf(rgb, width, height), scale);
  const channels = workChannels(rgb, width, height, scale);
  return { scale, gray, channels, er: eraseBackground(channels, gray) };
}

const WORK_EDGE = 1200;
const EDGE_LOW = 40;
const EDGE_HIGH = 100;
const grayOf = rgbToGray;

/** Étiquetage des composantes connexes (8-connexité) des pixels où mask === value. */
function label(mask: Uint8Array, w: number, h: number, value: number, eight: boolean): { labels: Int32Array; areas: number[]; touchesBorder: boolean[] } {
  const labels = new Int32Array(w * h);
  const areas = [0];
  const touchesBorder = [false];
  const stack: number[] = [];
  const offs = eight ? [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1] : [-w, -1, 1, w];
  let next = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== value || labels[i]) continue;
    next++;
    let area = 0;
    let border = false;
    labels[i] = next;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      area++;
      const x = p % w;
      const y = (p - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      for (const o of offs) {
        const q = p + o;
        if (q < 0 || q >= mask.length) continue;
        const qx = q % w;
        if (Math.abs(qx - x) > 1) continue;
        if (mask[q] === value && !labels[q]) {
          labels[q] = next;
          stack.push(q);
        }
      }
    }
    areas.push(area);
    touchesBorder.push(border);
  }
  return { labels, areas, touchesBorder };
}

export function segment(rgb: Uint8Array, width: number, height: number, opts: SegmentOptions = {}): Segmentation {
  const work = opts.work ?? prepareWork(rgb, width, height);
  const { scale, gray: grayWork, channels } = work;
  // Copie du masque de la gomme : les étapes suivantes peuvent le modifier, la gomme mise en cache reste intacte.
  const er = { ...work.er, mask: work.er.mask.slice() };
  const getFeatures = () => (work.features ??= textureFeatures(channels, grayWork, work.er.bgAt));
  // Gomme de fond locale (bg-eraser.ts) : modèle couleur du fond + teinte, reflets et texture du métal ;
  // l'ombre portée lisse est classée en fond. Le moteur d'ombre retire ensuite une ombre à bord net restante.
  // Trois filtres (filters.ts) : IA (si un masque IA est fourni), texture et palette, appris sur l'objet
  // métal de référence ; les autres objets de la photo sont écartés ; bord exact de la gomme.
  const fusion = fuseFilters(channels, grayWork, er.bgAt, er.mask, opts.aiMask ?? null, opts.removeShadow === false, getFeatures);
  const tex = fusion.texture;
  let mask = fusion.mask;
  // Filtre « supprimer une texture » : pixels de même texture que les points choisis retirés du détourage.
  let removedTexturePx = 0;
  if (opts.removeTextures?.length) {
    const picks = opts.removeTextures.map(([x, y]) => [x * scale, y * scale] as [number, number]);
    const rm = textureRemovalMask(getFeatures(), grayWork.width, grayWork.height, picks);
    mask = mask.slice();
    for (let i = 0; i < mask.length; i++) if (mask[i] && rm[i]) { mask[i] = 0; removedTexturePx++; }
  }
  const seg = withShadow(mask, rgb, width, height, scale, er.gray, er.edges, opts);
  if (opts.removeTextures?.length) seg.removedTextures = { count: opts.removeTextures.length, areaPx: Math.round(removedTexturePx / (scale * scale)) };
  seg.texture = tex ? { used: true, separation: tex.separation, discriminants: tex.discriminants } : { used: false, separation: 0, discriminants: [] };
  seg.filters = fusion.report;
  return seg;
}

/**
 * Détourage à partir d'un masque déjà calculé à la taille de travail (ex. masque rembg) :
 * mêmes étapes que segment() ensuite (moteur d'ombre, objets, axe de la lame).
 */
export function segmentFromWorkMask(mask: Uint8Array, rgb: Uint8Array, width: number, height: number, gray: Gray, edges: Uint8Array, opts: SegmentOptions = {}): Segmentation {
  const scale = Math.min(1, WORK_EDGE / Math.max(width, height));
  return withShadow(mask, rgb, width, height, scale, gray, edges, opts);
}

/** Masque alpha (taille photo, 0-255) → masque 0/1 à la taille de travail (filtre IA). */
export function alphaToWork(alpha: Uint8Array, width: number, height: number): Uint8Array {
  const scale = Math.min(1, WORK_EDGE / Math.max(width, height));
  const small = resizeArea({ data: alpha, width, height }, scale);
  const m = new Uint8Array(small.data.length);
  for (let i = 0; i < m.length; i++) m[i] = small.data[i] >= 128 ? 1 : 0;
  return m;
}

/** Taille de travail : rapport et image en niveaux de gris réduite. */
export function workGray(rgb: Uint8Array, width: number, height: number): { scale: number; gray: Gray } {
  const scale = Math.min(1, WORK_EDGE / Math.max(width, height));
  return { scale, gray: resizeArea(grayOf(rgb, width, height), scale) };
}

/** Ombre portée : détection (toujours), retrait du masque si demandé, puis objets du masque. */
function withShadow(mask: Uint8Array, rgb: Uint8Array, width: number, height: number, scale: number, gray: Gray, edges: Uint8Array, opts: SegmentOptions): Segmentation {
  const { width: w, height: h } = gray;
  const removedPx = peelCastShadow(mask, rgb, width, height, scale, gray, edges);
  const remove = opts.removeShadow !== false;
  let area = 0;
  if (removedPx) for (let i = 0; i < removedPx.length; i++) area += removedPx[i];
  let m = mask;
  if (removedPx && remove) {
    m = new Uint8Array(mask.length);
    for (let i = 0; i < m.length; i++) m[i] = mask[i] && !removedPx[i] ? 1 : 0;
    m = morph(morph(m, w, h, 1, false), w, h, 1, true);
  }
  let seg = fromMask(m, w, h, scale);
  let shadowPx = removedPx;
  // Ombre restée sous la clé (côté sud, opposé aux entailles), surtout sous la tête : le contact y est
  // très sombre et le détourage IA la garde avec l'objet. Elle abaissait le bas de la tête, donc l'axe X.
  const south = peelSouthShadow(m, seg, rgb, width, height, gray, edges);
  if (south) {
    for (let i = 0; i < south.length; i++) area += south[i];
    if (remove) {
      const m2 = new Uint8Array(m.length);
      for (let i = 0; i < m2.length; i++) m2[i] = m[i] && !south[i] ? 1 : 0;
      seg = fromMask(m2, w, h, scale);
    }
    shadowPx = shadowPx ? shadowPx.map((v, i) => v | south[i]) : south;
  }
  seg.shadow = { present: area > 0, removed: area > 0 && remove, areaPx: Math.round(area / (scale * scale)) };
  if (shadowPx) seg.shadowMask = shadowPx;
  return seg;
}

/**
 * Ombre portée SOUS la clé (côté opposé aux entailles, « sud » quand la clé est dents au nord).
 * Colonne par colonne le long de la clé, on remonte depuis le bas du masque tant que le pixel ressemble
 * à une ombre (plus sombre que le fond local, même teinte, peu texturé) et n'est pas un contour net ;
 * l'ombre n'est retirée que si la remontée s'arrête sur un contour (bord réel du métal) avant la
 * profondeur maximale (18 % de la hauteur de la clé). Les coupes sont lissées (médiane sur 9 colonnes) :
 * une colonne isolée ne creuse jamais la clé.
 */
function peelSouthShadow(mask: Uint8Array, seg: Segmentation, rgb: Uint8Array, width: number, height: number, gray: Gray, edges: Uint8Array): Uint8Array | null {
  const f = keyFrame(seg);
  if (!f) return null;
  const { width: w, height: h, data: g } = gray;
  const n = w * h;
  const { labels, scale } = seg;
  const [ux, uy] = f.u;
  const [nx, ny] = f.n;
  const ox = f.origin[0] * scale, oy = f.origin[1] * scale;
  // Étendue de la clé (travail) dans le repère (s le long de X, t vers les entailles).
  let sMin = Infinity, sMax = -Infinity, tMin = Infinity, tMax = -Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (labels[y * w + x] !== f.componentId) continue;
    const s = (x - ox) * ux + (y - oy) * uy, t = (x - ox) * nx + (y - oy) * ny;
    if (s < sMin) sMin = s;
    if (s > sMax) sMax = s;
    if (t < tMin) tMin = t;
    if (t > tMax) tMax = t;
  }
  if (!Number.isFinite(sMin) || sMax - sMin < 20) return null;
  const nb = Math.ceil(sMax - sMin) + 1;
  const bottom = new Float64Array(nb).fill(Infinity);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (labels[y * w + x] !== f.componentId) continue;
    const s = (x - ox) * ux + (y - oy) * uy, t = (x - ox) * nx + (y - oy) * ny;
    const k = Math.round(s - sMin);
    if (t < bottom[k]) bottom[k] = t;
  }
  // Fond local (moyenne hors masque, large fenêtre) et texture (écart-type local, rayon 2).
  const [R, G, B] = workChannels(rgb, width, height, scale);
  const rb = Math.max(8, Math.round(Math.min(w, h) * 0.06));
  const out = new Float64Array(n), gv = new Float64Array(n), rv = new Float64Array(n), grv = new Float64Array(n), bv = new Float64Array(n);
  const one = new Float64Array(n), v1 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    one[i] = 1;
    v1[i] = g[i];
    if (mask[i]) continue;
    out[i] = 1;
    gv[i] = g[i];
    rv[i] = R[i];
    grv[i] = G[i];
    bv[i] = B[i];
  }
  const cnt = boxSum(out, w, h, rb), bgG = boxSum(gv, w, h, rb), bgR = boxSum(rv, w, h, rb), bgGr = boxSum(grv, w, h, rb), bgB = boxSum(bv, w, h, rb);
  const c2 = boxSum(one, w, h, 2), s1 = boxSum(v1, w, h, 2);
  // Texture « détendancée » (gris − moyenne locale) : la rampe d'une ombre de contact (sombre au pied de
  // la clé, plus claire vers le fond) n'y compte pas, les stries et reflets du métal si.
  const hp = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const d = g[i] - s1[i] / c2[i];
    hp[i] = d * d;
  }
  const sh = boxSum(hp, w, h, 2);
  const sd = (i: number) => Math.sqrt(sh[i] / c2[i]);
  const bgSd: number[] = [];
  for (let i = 0; i < n; i += 7) if (!mask[i]) bgSd.push(sd(i));
  bgSd.sort((a, b) => a - b);
  // Texture : l'ombre a au plus le grain du fond (×3) ; le vrai tri se fait sur le bord net et la
  // luminosité (le métal au-dessus de l'ombre est nettement plus clair qu'elle, ou d'une autre teinte).
  const sdMax = Math.max(12, 3 * (bgSd[bgSd.length >> 1] ?? 0));
  /** Teinte d'ombre : plus sombre que le fond local, même chromaticité (sans critère de texture). */
  const shadowTone = (i: number) => {
    if (cnt[i] < 20) return false;
    const k = cnt[i];
    const ratio = g[i] / Math.max(1, bgG[i] / k);
    if (ratio < 0.08 || ratio > 0.95) return false;
    const sum = R[i] + G[i] + B[i] + 1;
    const bsum = (bgR[i] + bgGr[i] + bgB[i]) / k + 1;
    const dc = Math.abs(R[i] / sum - bgR[i] / k / bsum) + Math.abs(G[i] / sum - bgGr[i] / k / bsum) + Math.abs(B[i] / sum - bgB[i] / k / bsum);
    return dc <= 0.08;
  };
  const SKIP = 3;
  const maxDepth = Math.max(SKIP + 4, Math.round((tMax - tMin) * 0.18));
  const cut = new Float64Array(nb);
  for (let k = 0; k < nb; k++) {
    if (!Number.isFinite(bottom[k])) continue;
    const s = sMin + k;
    let r = 0;
    let stopped = false;
    let runSum = 0, runN = 0;
    let stopAt = -1;
    for (let d = 0; d <= maxDepth; d++) {
      const t = bottom[k] + d;
      const x = Math.round(ox + s * ux + t * nx), y = Math.round(oy + s * uy + t * ny);
      if (x < 0 || y < 0 || x >= w || y >= h) break;
      const i = y * w + x;
      if (!mask[i]) continue; // trou du masque : on poursuit
      // Bordure ombre / fond (SKIP premiers pixels) : ni contour ni texture n'y sont fiables, seule la teinte compte.
      if (d < SKIP) {
        if (!shadowTone(i)) break;
        r = d + 1;
        continue;
      }
      // Fin de l'ombre : teinte qui n'est plus celle d'une ombre, ou contour net / texture du métal sur un
      // pixel nettement plus clair que l'ombre déjà parcourue (un contour DANS l'ombre, plus sombre, n'arrête pas).
      const brighter = runN > 0 && g[i] > 1.15 * (runSum / runN);
      if (!shadowTone(i) || ((edges[i] || sd(i) >= sdMax) && brighter)) {
        stopped = true;
        stopAt = d;
        break;
      }
      runSum += g[i];
      runN++;
      r = d + 1;
    }
    // Au moins 2 pixels d'ombre au-delà de la bordure : une clé sans ombre n'est jamais rognée.
    if (!stopped || r < SKIP + 2 || !runN) continue;
    // Au-dessus de l'ombre, le métal : plus clair que l'ombre (×1,15), ou d'une autre teinte.
    // Sinon (gravure, tête sombre en plastique), on ne coupe pas.
    let mSum = 0, mN = 0, otherTone = false;
    for (let d = stopAt; d < stopAt + 3; d++) {
      const t = bottom[k] + d;
      const x = Math.round(ox + s * ux + t * nx), y = Math.round(oy + s * uy + t * ny);
      if (x < 0 || y < 0 || x >= w || y >= h) break;
      const i = y * w + x;
      if (!mask[i]) continue;
      mSum += g[i];
      mN++;
      if (!shadowTone(i)) otherTone = true;
    }
    if (mN && (otherTone || mSum / mN > 1.15 * (runSum / runN))) cut[k] = r;
  }
  // Lissage : médiane sur 9 colonnes (une coupe doit être portée par ses voisines).
  const smooth = new Float64Array(nb);
  let any = false;
  for (let k = 0; k < nb; k++) {
    const win: number[] = [];
    for (let j = Math.max(0, k - 4); j <= Math.min(nb - 1, k + 4); j++) win.push(cut[j]);
    win.sort((a, b) => a - b);
    smooth[k] = Math.min(cut[k] || win[win.length >> 1], win[win.length >> 1]);
    if (smooth[k] >= SKIP + 2) any = true;
  }
  if (!any) return null;
  const res = new Uint8Array(n);
  let count = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (labels[i] !== f.componentId) continue;
    const s = (x - ox) * ux + (y - oy) * uy, t = (x - ox) * nx + (y - oy) * ny;
    const k = Math.round(s - sMin);
    if (smooth[k] >= SKIP + 2 && t < bottom[k] + smooth[k]) {
      res[i] = 1;
      count++;
    }
  }
  return count >= 20 ? res : null;
}

/**
 * Détourage à partir d'un masque alpha calculé par IA (rembg, voir background-removal.ts),
 * aux dimensions de la photo. Même résultat que segment() : composantes, axe de la lame, dos rectiligne.
 */
export function segmentFromAlpha(alpha: Uint8Array, width: number, height: number, rgb?: Uint8Array, opts: SegmentOptions = {}): Segmentation {
  const scale = Math.min(1, WORK_EDGE / Math.max(width, height));
  const small = resizeArea({ data: alpha, width, height }, scale);
  const w = small.width;
  const h = small.height;
  let mask: Uint8Array = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = small.data[i] >= 128 ? 1 : 0;
  // Ouverture : retire les pixels isolés laissés par le modèle.
  mask = morph(morph(mask, w, h, 1, false), w, h, 1, true);
  if (!rgb) return fromMask(mask, w, h, scale);
  // Le modèle IA garde souvent l'ombre portée avec l'objet : même moteur d'ombre que le détourage local.
  const gray = medianBlur5(resizeArea(grayOf(rgb, width, height), scale));
  const edges = canny(gray, EDGE_LOW, EDGE_HIGH, sobel(gray));
  return withShadow(mask, rgb, width, height, scale, gray, edges, opts);
}

/** Objets du masque (taille de travail) : composantes assez grandes, axe principal, dos de la lame. */
function fromMask(mask: Uint8Array, w: number, h: number, scale: number): Segmentation {
  const n = w * h;
  // 5) Objets : composantes assez grandes, avec leur axe principal (ACP).
  const objs = label(mask, w, h, 1, true);
  const minArea = Math.max(150, n * 0.001);
  // Les zones qui touchent le bord de la photo (table, ombre, bande sombre) ne sont pas la clé.
  let keep = objs.areas.map((a, l) => l > 0 && a >= minArea && !objs.touchesBorder[l]);
  if (!keep.some(Boolean)) keep = objs.areas.map((a, l) => l > 0 && a >= minArea);
  const sums = objs.areas.map(() => ({ sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }));
  for (let i = 0; i < n; i++) {
    const l = objs.labels[i];
    if (!l) continue;
    if (!keep[l]) {
      objs.labels[i] = 0;
      continue;
    }
    const x = i % w;
    const y = (i - x) / w;
    const s = sums[l];
    s.sx += x;
    s.sy += y;
    s.sxx += x * x;
    s.syy += y * y;
    s.sxy += x * y;
    s.x0 = Math.min(s.x0, x);
    s.x1 = Math.max(s.x1, x);
    s.y0 = Math.min(s.y0, y);
    s.y1 = Math.max(s.y1, y);
  }
  const components: Component[] = [];
  objs.areas.forEach((area, id) => {
    if (!keep[id]) return;
    const s = sums[id];
    const cx = s.sx / area;
    const cy = s.sy / area;
    const vxx = s.sxx / area - cx * cx;
    const vyy = s.syy / area - cy * cy;
    const vxy = s.sxy / area - cx * cy;
    const angle = 0.5 * Math.atan2(2 * vxy, vxx - vyy);
    components.push({ id, area, cx, cy, ux: Math.cos(angle), uy: Math.sin(angle), extent: Math.hypot(s.x1 - s.x0, s.y1 - s.y0), edge: null });
  });
  for (const c of components) {
    // Axe de la lame seule (sans la tête), puis bord rectiligne parallèle s'il existe (dos de lame).
    const blade = bladeAxis(objs.labels, w, c);
    if (blade) [c.ux, c.uy] = blade;
    const axis = straightEdgeAxis(objs.labels, w, h, c);
    if (axis) {
      c.ux = axis.ux;
      c.uy = axis.uy;
      c.edge = axis.point;
    }
  }
  return { width: w, height: h, scale, labels: objs.labels, components };
}

/** Somme sur la fenêtre carrée de rayon r (image intégrale, bords tronqués). */
export function boxSum(src: Float64Array, w: number, h: number, r: number): Float64Array {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      out[y * w + x] = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
    }
  }
  return out;
}

/**
 * Retire du masque l'ombre portée de la clé. Un pixel d'ombre est :
 * - plus sombre que le fond local (rapport 0,25 à 0,92), de même teinte (chromaticité proche de celle du fond) ;
 * - lisse (écart-type local faible), alors que le métal a des reflets et une texture.
 * L'ombre est retirée par propagation depuis le bord extérieur du masque, à travers des pixels d'ombre
 * qui ne sont pas des contours nets, sur une profondeur limitée : la clé elle-même n'est jamais atteinte.
 */
function peelCastShadow(mask: Uint8Array, rgb: Uint8Array, width: number, height: number, scale: number, gray: Gray, edges: Uint8Array): Uint8Array | null {
  const { width: w, height: h, data: g } = gray;
  const n = w * h;
  if (!mask.some(Boolean)) return null;
  const [R, G, B] = workChannels(rgb, width, height, scale);
  // Fond local (moyenne des pixels hors masque dans une large fenêtre), par canal et en gris.
  const rb = Math.max(8, Math.round(Math.min(w, h) * 0.06));
  const out = new Float64Array(n), gv = new Float64Array(n), rv = new Float64Array(n), grv = new Float64Array(n), bv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (mask[i]) continue;
    out[i] = 1;
    gv[i] = g[i];
    rv[i] = R[i];
    grv[i] = G[i];
    bv[i] = B[i];
  }
  const cnt = boxSum(out, w, h, rb);
  const bgG = boxSum(gv, w, h, rb), bgR = boxSum(rv, w, h, rb), bgGr = boxSum(grv, w, h, rb), bgB = boxSum(bv, w, h, rb);
  const nb = [-1, 1, -w, w];
  const notMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) notMask[i] = mask[i] ? 0 : 1;
  // Distance (4-connexité) de chaque pixel du masque au fond.
  const dist = new Int32Array(n).fill(-1);
  const dq: number[] = [];
  for (let i = 0; i < n; i++) if (!mask[i]) { dist[i] = 0; dq.push(i); }
  for (let q = 0; q < dq.length; q++) {
    const i = dq[q];
    const x = i % w;
    for (const o of nb) {
      const j = i + o;
      if (j < 0 || j >= n || dist[j] >= 0 || Math.abs((j % w) - x) > 1) continue;
      dist[j] = dist[i] + 1;
      dq.push(j);
    }
  }
  // Texture : écart-type local (rayon 2) du gris.
  const one = new Float64Array(n), sq = new Float64Array(n), val = new Float64Array(n);
  for (let i = 0; i < n; i++) { one[i] = 1; val[i] = g[i]; sq[i] = g[i] * g[i]; }
  const c2 = boxSum(one, w, h, 2), s1 = boxSum(val, w, h, 2), s2 = boxSum(sq, w, h, 2);
  // Résidu « détendancé » (gris − moyenne locale) : une rampe linéaire y disparaît.
  const hp2 = new Float64Array(n);
  for (let i = 0; i < n; i++) { const d = g[i] - s1[i] / c2[i]; hp2[i] = d * d; }
  const sh2 = boxSum(hp2, w, h, 2);
  const { dx: gx, dy: gy } = sobel(gray);
  const rawSd = (i: number) => {
    const m = s1[i] / c2[i];
    return Math.sqrt(Math.max(0, s2[i] / c2[i] - m * m));
  };
  /**
   * Texture d'un pixel. Ombre douce (pénombre) : la luminosité monte en rampe vers le fond ; son
   * écart-type brut est fort mais c'est une rampe. Si le gradient pointe vers l'extérieur (vers le fond
   * le plus proche) et que le résidu détendancé est faible, on prend le résidu (texture d'une rampe = 0).
   * Les stries du métal, elles, courent le long du bord, pas vers le fond.
   */
  const sdAt = (i: number) => {
    const raw = rawSd(i);
    const det = Math.sqrt(sh2[i] / c2[i]);
    if (det >= raw * 0.5) return raw;
    const x = i % w, y = (i - x) / w;
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1 || dist[i] < 0) return raw;
    // Direction vers le fond : décroissance de la distance au fond.
    const ox = dist[i - 1] - dist[i + 1], oy = dist[i - w] - dist[i + w];
    const gl = Math.hypot(gx[i], gy[i]), ol = Math.hypot(ox, oy);
    if (gl < 1 || ol < 1e-6) return raw;
    // Luminosité croissante vers le fond clair, ou décroissante vers un fond sombre : |cos| élevé.
    const cos = (gx[i] * ox + gy[i] * oy) / (gl * ol);
    return Math.abs(cos) > 0.8 ? det : raw;
  };
  // Grain du fond (médiane de l'écart-type local hors masque) : sur un fond granuleux (similicuir),
  // l'ombre a le grain du fond, assombri ; elle reste « lisse » par rapport au métal.
  const bgSd: number[] = [];
  for (let i = 0; i < n; i += 7) if (!mask[i]) bgSd.push(sdAt(i));
  bgSd.sort((a, b) => a - b);
  const sdMax = Math.max(2.5, 1.5 * (bgSd[bgSd.length >> 1] ?? 0));

  const shadowLike = (i: number) => {
    if (!mask[i] || cnt[i] < 20) return false;
    const k = cnt[i];
    const bg = bgG[i] / k;
    const ratio = g[i] / Math.max(1, bg);
    if (ratio < 0.25 || ratio > 0.92) return false;
    const sum = R[i] + G[i] + B[i] + 1;
    const bsum = (bgR[i] + bgGr[i] + bgB[i]) / k + 1;
    const dc = Math.abs(R[i] / sum - bgR[i] / k / bsum) + Math.abs(G[i] / sum - bgGr[i] / k / bsum) + Math.abs(B[i] / sum - bgB[i] / k / bsum);
    // 0,05 : sur photo réelle, l'ombre collée au nickel prend un reflet chaud (écart ≈ 0,045).
    if (dc > 0.05) return false;
    return sdAt(i) < sdMax;
  };

  // Une ombre est une bande mince entre le fond et la clé.
  const maxDepth = Math.max(4, Math.round(Math.min(w, h) * 0.03));
  // Graines : pixels d'ombre à 3 px au plus du fond (la bordure même, à cheval sur l'ombre et le fond, n'est pas lisse).
  const seed = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (mask[i] && dist[i] <= 3 && shadowLike(i)) seed[i] = 1;

  // Propagation par zone : une zone n'est retirée que si elle reste mince (jamais au-delà de maxDepth
  // du fond) et forme une bande entre le fond et la clé.
  const removed = new Uint8Array(n);
  const zone = new Int32Array(n);
  let zid = 0;
  for (let s0 = 0; s0 < n; s0++) {
    if (!seed[s0] || zone[s0]) continue;
    zid++;
    const members = [s0];
    zone[s0] = zid;
    let deep = 0;
    for (let q = 0; q < members.length; q++) {
      const i = members[q];
      if (dist[i] > maxDepth) deep++;
      const x = i % w;
      for (const o of nb) {
        const j = i + o;
        if (j < 0 || j >= n || zone[j] || !mask[j] || Math.abs((j % w) - x) > 1) continue;
        if (!seed[j] && (edges[j] || !shadowLike(j))) continue;
        zone[j] = zid;
        members.push(j);
      }
    }
    // Mince : quelques pixels profonds tolérés (2 %) — l'ombre s'accumule dans les angles rentrants
    // (entre la tête et la lame), loin du fond ; une clé uniforme, elle, serait profonde partout.
    const thin = deep <= Math.max(10, members.length * 0.02);
    if (!thin || members.length < 20) continue;
    let onKey = 0;
    let onBg = 0;
    for (const i of members) {
      const x = i % w;
      for (const o of nb) {
        const j = i + o;
        if (j < 0 || j >= n || Math.abs((j % w) - x) > 1) continue;
        if (zone[j] === zid) continue;
        // Côté fond : le fond lui-même ou le liseré (≤ 3 px du fond) ; côté clé : le reste du masque.
        if (dist[j] <= 3) onBg++;
        else onKey++;
      }
    }
    // Bande d'ombre : longée d'un côté par le fond, de l'autre par la clé (contacts comparables).
    // Une zone lisse qui ne touche presque que le fond (clé uniforme) ou que la clé (reflet, rayure) est gardée.
    if (onKey < 0.4 * onBg || onBg < 0.4 * onKey) continue;
    for (const i of members) removed[i] = 1;
  }
  if (!removed.some(Boolean)) return null;
  // Liseré restant entre l'ombre retirée et le fond (bord de l'ombre) : retiré aussi.
  const nearRemoved = morph(removed, w, h, 3, true);
  const res = new Uint8Array(n);
  for (let i = 0; i < n; i++) res[i] = mask[i] && (removed[i] || (dist[i] <= 3 && nearRemoved[i])) ? 1 : 0;
  return res;
}

/** Canaux R, G, B de la photo à la taille de travail. */
export function workChannels(rgb: Uint8Array, width: number, height: number, scale: number): [Uint8Array, Uint8Array, Uint8Array] {
  const chan = (c: number) => resizeAreaStrided(rgb, width, height, 3, c, scale).data;
  return [chan(0), chan(1), chan(2)];
}

/** Projections (s le long de u, t le long de la normale) des pixels d'une composante. */
function project(labels: Int32Array, w: number, c: Component, px: number, py: number, ux: number, uy: number) {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== c.id) continue;
    const x = i % w;
    const y = (i - x) / w;
    out.push([(x - px) * ux + (y - py) * uy, -(x - px) * uy + (y - py) * ux]);
  }
  return out;
}

/** Profil de largeur le long de s (une case par pixel de travail) : min et max de t. */
function widthProfile(pts: Array<[number, number]>, sMin: number, sMax: number) {
  const nb = Math.max(1, Math.ceil(sMax - sMin) + 1);
  const lo = new Float64Array(nb).fill(Infinity);
  const hi = new Float64Array(nb).fill(-Infinity);
  for (const [sv, tv] of pts) {
    const k = Math.min(nb - 1, Math.max(0, Math.floor(sv - sMin)));
    if (tv < lo[k]) lo[k] = tv;
    if (tv > hi[k]) hi[k] = tv;
  }
  const width = new Float64Array(nb);
  for (let k = 0; k < nb; k++) width[k] = hi[k] >= lo[k] ? hi[k] - lo[k] : 0;
  return width;
}

/**
 * La tête est du côté de la largeur maximale (profil lissé) : un anneau ou un fil accroché à la tête,
 * minces, ne trompent pas ce critère comme ils trompaient une moyenne sur les extrémités.
 */
function headAtStart(width: Float64Array): boolean {
  const nb = width.length;
  const k = Math.max(1, Math.round(nb * 0.03));
  let best = -1;
  let at = 0;
  for (let i = 0; i < nb; i++) {
    let sum = 0;
    let cnt = 0;
    for (let j = Math.max(0, i - k); j <= Math.min(nb - 1, i + k); j++) { sum += width[j]; cnt++; }
    if (sum / cnt > best) { best = sum / cnt; at = i; }
  }
  return at < nb / 2;
}

const median = (v: number[]) => {
  const a = [...v].sort((x, y) => x - y);
  return a.length ? a[Math.floor(a.length / 2)] : 0;
};

/**
 * Axe de la lame : ACP des pixels situés côté pointe (la tête, plus large, est écartée).
 * Indispensable pour les clés réversibles, sans bord rectiligne. Null pour un objet rond.
 */
function bladeAxis(labels: Int32Array, w: number, c: Component): [number, number] | null {
  const pts = project(labels, w, c, c.cx, c.cy, c.ux, c.uy);
  let sMin = Infinity, sMax = -Infinity;
  for (const [sv] of pts) { sMin = Math.min(sMin, sv); sMax = Math.max(sMax, sv); }
  const len = sMax - sMin;
  const width = widthProfile(pts, sMin, sMax);
  const nb = width.length;
  // Objet peu allongé (pièce) : pas de lame.
  if (len < 1.6 * width.reduce((m, v) => (v > m ? v : m), -Infinity)) return null;
  const headAtMin = headAtStart(width);
  const lo = headAtMin ? sMin + len * 0.45 : sMin + len * 0.05;
  const hi = headAtMin ? sMax - len * 0.05 : sMax - len * 0.45;
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  pts.forEach(([sv, tv]) => {
    if (sv < lo || sv > hi) return;
    const x = c.cx + sv * c.ux - tv * c.uy;
    const y = c.cy + sv * c.uy + tv * c.ux;
    n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  });
  if (n < 30) return null;
  const mx = sx / n;
  const my = sy / n;
  const angle = 0.5 * Math.atan2(2 * (sxy / n - mx * my), sxx / n - mx * mx - (syy / n - my * my));
  let ux = Math.cos(angle);
  let uy = Math.sin(angle);
  if (ux * c.ux + uy * c.uy < 0) { ux = -ux; uy = -uy; }
  return [ux, uy];
}

/**
 * Direction du plus long bord rectiligne du contour (dos de la lame d'une clé plate), par RANSAC.
 * Renvoie null si aucun segment droit assez long (pièce, objet rond).
 */
function straightEdgeAxis(labels: Int32Array, w: number, h: number, c: Component): { ux: number; uy: number; point: Point } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (labels[i] !== c.id) continue;
      if (labels[i - 1] !== c.id || labels[i + 1] !== c.id || labels[i - w] !== c.id || labels[i + w] !== c.id) {
        xs.push(x);
        ys.push(y);
      }
    }
  }
  const m = xs.length;
  if (m < 20) return null;
  let seed = 12345;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % m;
  const minSpan = c.extent * 0.15;
  let best = 0;
  let bestLine: [number, number, number, number] | null = null;
  for (let it = 0; it < 400; it++) {
    const a = rand();
    const b = rand();
    const dx = xs[b] - xs[a];
    const dy = ys[b] - ys[a];
    const len = Math.hypot(dx, dy);
    if (len < minSpan) continue;
    const ux = dx / len;
    const uy = dy / len;
    // Le dos de la lame est presque parallèle à l'axe de la clé (les côtés de la tête ne le sont pas).
    if (Math.abs(ux * c.ux + uy * c.uy) < Math.cos((20 * Math.PI) / 180)) continue;
    let count = 0;
    for (let k = 0; k < m; k++) if (Math.abs(-(xs[k] - xs[a]) * uy + (ys[k] - ys[a]) * ux) <= 1.5) count++;
    if (count > best) {
      best = count;
      bestLine = [xs[a], ys[a], ux, uy];
    }
  }
  if (!bestLine || best < c.extent * 0.2) return null;
  // Ajustement final (ACP) sur les points du segment retenu.
  const [x0, y0, ux, uy] = bestLine;
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let k = 0; k < m; k++) {
    if (Math.abs(-(xs[k] - x0) * uy + (ys[k] - y0) * ux) > 1.5) continue;
    n++; sx += xs[k]; sy += ys[k]; sxx += xs[k] ** 2; syy += ys[k] ** 2; sxy += xs[k] * ys[k];
  }
  const mx = sx / n;
  const my = sy / n;
  const angle = 0.5 * Math.atan2(2 * (sxy / n - mx * my), sxx / n - mx * mx - (syy / n - my * my));
  return { ux: Math.cos(angle), uy: Math.sin(angle), point: [mx, my] };
}

export interface KeyFrame {
  /** Origine des axes (croisement de la croix), en pixels de la photo originale. */
  origin: Point;
  /** Axe X : le long de la lame, de la tête vers la pointe (vecteur unitaire). */
  u: Point;
  /** Axe Y : perpendiculaire, du dos de la lame vers les entailles (vecteur unitaire). */
  n: Point;
  /** Étendue de la clé autour de l'origine, en pixels de la photo originale. */
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  /** Longueur de la clé (tête → pointe) en pixels. */
  lengthPx: number;
  /** Composante (objet) de la clé dans la segmentation. */
  componentId: number;
}

/**
 * Repère de la clé en forme de croix latine, pour toute clé plate et toute orientation :
 * X le long de la lame (dos rectiligne, ou axe central pour une clé réversible), orienté vers la
 * pointe ; Y perpendiculaire, orienté vers les entailles, croisant X à l'épaulement (au tiers de
 * la longueur côté tête si l'épaulement n'est pas net).
 */
export function keyFrame(seg: Segmentation): KeyFrame | null {
  // La clé : objet le plus grand parmi ceux qui ont une lame (allongés), sinon le plus grand.
  const elongated = seg.components.filter((c) => c.edge || c.extent * c.extent > 4 * c.area);
  const pool = elongated.length ? elongated : seg.components;
  if (!pool.length) return null;
  const c = pool.reduce((a, b) => (b.area > a.area ? b : a));
  const { width: w, labels, scale } = seg;
  const [px, py] = c.edge ?? [c.cx, c.cy];
  let ux = c.ux;
  let uy = c.uy;
  let pts = project(labels, w, c, px, py, ux, uy);
  let sMin = Infinity, sMax = -Infinity;
  for (const [sv] of pts) { sMin = Math.min(sMin, sv); sMax = Math.max(sMax, sv); }
  let width = widthProfile(pts, sMin, sMax);
  const nb = width.length;
  // La tête est l'extrémité la plus large : X est orienté vers l'autre extrémité (la pointe).
  if (!headAtStart(width)) {
    ux = -ux;
    uy = -uy;
    pts = pts.map(([sv, tv]) => [-sv, -tv]);
    [sMin, sMax] = [-sMax, -sMin];
    width = width.reverse();
  }
  let nx = -uy;
  let ny = ux;
  // Y positif vers l'intérieur de la clé (du dos de la lame vers les entailles).
  let sumT = 0;
  for (const p of pts) sumT += p[1];
  if (c.edge && sumT < 0) {
    nx = -nx;
    ny = -ny;
    pts = pts.map(([sv, tv]) => [sv, -tv]);
  }
  let tMin = Infinity, tMax = -Infinity;
  for (const [, tv] of pts) { tMin = Math.min(tMin, tv); tMax = Math.max(tMax, tv); }
  // Sans bord rectiligne (clé réversible) : X passe par le milieu de la lame.
  let mid = 0;
  if (!c.edge) {
    const lo: number[] = [];
    const hi: number[] = [];
    const len = sMax - sMin;
    for (const [sv, tv] of pts) if (sv > sMin + len * 0.55 && sv < sMax - len * 0.05) { lo.push(tv); hi.push(tv); }
    if (lo.length) mid = (lo.reduce((m, v) => (v < m ? v : m), Infinity) + hi.reduce((m, v) => (v > m ? v : m), -Infinity)) / 2;
  }
  tMin -= mid;
  tMax -= mid;
  // Épaulement : en partant de la pointe, première position où la clé s'élargit nettement
  // par rapport à la lame (largeur médiane de la moitié côté pointe).
  const bladeWidth = median(Array.from(width.subarray(Math.floor(nb * 0.55), Math.floor(nb * 0.95))));
  let shoulder = -1;
  for (let k = Math.floor(nb * 0.9); k >= 2; k--) {
    if (width[k] > bladeWidth * 1.3 && width[k - 1] > bladeWidth * 1.3 && width[k - 2] > bladeWidth * 1.3) {
      shoulder = k + 1;
      break;
    }
  }
  const s0 = shoulder > nb * 0.08 && shoulder < nb * 0.7 ? sMin + shoulder : sMin + (sMax - sMin) / 3;
  const ox = px + s0 * ux + mid * nx;
  const oy = py + s0 * uy + mid * ny;
  return {
    origin: [ox / scale, oy / scale],
    u: [ux, uy],
    n: [nx, ny],
    xMin: (sMin - s0) / scale,
    xMax: (sMax - s0) / scale,
    yMin: tMin / scale,
    yMax: tMax / scale,
    lengthPx: (sMax - sMin) / scale,
    componentId: c.id,
  };
}

/** Masque alpha (0/255) à la taille de travail, pour le PNG détouré. */
export function alphaMask(seg: Segmentation): Uint8Array {
  const a = new Uint8Array(seg.labels.length);
  for (let i = 0; i < a.length; i++) a[i] = seg.labels[i] ? 255 : 0;
  return a;
}

function sample(g: Gray, x: number, y: number): number {
  const x0 = Math.max(0, Math.min(g.width - 2, Math.floor(x)));
  const y0 = Math.max(0, Math.min(g.height - 2, Math.floor(y)));
  const tx = Math.max(0, Math.min(1, x - x0));
  const ty = Math.max(0, Math.min(1, y - y0));
  const i = y0 * g.width + x0;
  const d = g.data;
  return (d[i] * (1 - tx) + d[i + 1] * tx) * (1 - ty) + (d[i + g.width] * (1 - tx) + d[i + g.width + 1] * tx) * ty;
}

/**
 * Affine un bord en pleine résolution : maximum du gradient le long de (nx, ny), orienté vers
 * l'extérieur. La recherche va plus loin vers l'intérieur (ombre ou halo pris dans le masque).
 */
function refineEdge(gray: Gray, p: Point, nx: number, ny: number, outward: number, inward: number): Point {
  let best = 0;
  let bestT = 0;
  for (let t = -inward; t <= outward; t += 0.25) {
    const x = p[0] + t * nx;
    const y = p[1] + t * ny;
    if (x < 1 || y < 1 || x >= gray.width - 2 || y >= gray.height - 2) continue;
    const gr = Math.abs(sample(gray, x + 0.5 * nx, y + 0.5 * ny) - sample(gray, x - 0.5 * nx, y - 0.5 * ny));
    if (gr > best) {
      best = gr;
      bestT = t;
    }
  }
  return [p[0] + bestT * nx, p[1] + bestT * ny];
}

export interface SnapResult {
  /** Repère [haut, bas] en pixels de la photo originale. */
  segment: [Point, Point];
  componentId: number;
}

/**
 * Repère accroché au contour : droite perpendiculaire à l'axe de l'objet passant par le clic,
 * du bord haut au bord bas de la portion de métal la plus proche du clic.
 */
export function snapMarker(seg: Segmentation, gray: Gray, click: Point): SnapResult | null {
  const { width: w, height: h, scale, labels } = seg;
  const px = click[0] * scale;
  const py = click[1] * scale;
  const maxGap = Math.min(w, h) * 0.08;
  let best: { d: number; t0: number; t1: number; c: Component; nx: number; ny: number } | null = null;
  for (const c of seg.components) {
    let nx = -c.uy;
    let ny = c.ux;
    if (ny < 0 || (ny === 0 && nx < 0)) {
      nx = -nx;
      ny = -ny;
    }
    const L = c.extent;
    let runStart: number | null = null;
    const step = 0.5;
    for (let t = -L; t <= L + step; t += step) {
      const x = Math.round(px + t * nx);
      const y = Math.round(py + t * ny);
      const inside = t <= L && x >= 0 && y >= 0 && x < w && y < h && labels[y * w + x] === c.id;
      if (inside && runStart === null) runStart = t;
      if (!inside && runStart !== null) {
        const t0 = runStart;
        const t1 = t - step;
        runStart = null;
        const d = t0 <= 0 && t1 >= 0 ? 0 : Math.min(Math.abs(t0), Math.abs(t1));
        if (d <= maxGap && (!best || d < best.d)) best = { d, t0, t1, c, nx, ny };
      }
    }
  }
  if (!best || best.t1 - best.t0 < 2) return null;
  const { t0, t1, nx, ny } = best;
  const toFull = (t: number): Point => [(px + t * nx) / scale, (py + t * ny) / scale];
  const outward = 1.5 / scale + 2;
  const inward = Math.min(4 / scale + 4, ((t1 - t0) / scale) * 0.25);
  // Bords de la portion de métal (à mi-pas des derniers pixels intérieurs), affinés en pleine résolution.
  const a = refineEdge(gray, toFull(t0 - 0.25), -nx, -ny, outward, inward);
  const b = refineEdge(gray, toFull(t1 + 0.25), nx, ny, outward, inward);
  return { segment: a[1] <= b[1] ? [a, b] : [b, a], componentId: best.c.id };
}
