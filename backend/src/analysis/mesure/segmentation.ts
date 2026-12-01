/**
 * Détourage de la clé à partir du masque de la gomme locale (background-removal.ts) : objets du masque,
 * axe de la lame, dos rectiligne, accrochage des repères. Aucun filtre local (texture, palette, ombre).
 */
import { Gray, resizeArea, resizeAreaStrided } from './vision';
import { Point } from '../analysis.types';
import { profilCle, voteDentsHaut } from './geometrie-cle';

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
  /** L'utilisateur a retourné la clé (« dents de l'autre côté ») : Y du repère inversé après le vote. */
  inverserDents?: boolean;
}

export interface ShadowInfo {
  /** Ombre à bord net trouvée dans le détourage. */
  present: boolean;
  /** Ombre retirée du détourage . */
  removed: boolean;
  /** Surface de l'ombre trouvée, en pixels de la photo originale. */
  areaPx: number;
}

const WORK_EDGE = 1200;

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

/**
 * Détourage : masque alpha de la gomme locale (taille photo, 0-255) réduit à la taille de travail,
 * puis objets, axe de la lame et dos rectiligne.
 */
export function segment(alpha: Uint8Array, width: number, height: number): Segmentation {
  const scale = Math.min(1, WORK_EDGE / Math.max(width, height));
  const small = resizeArea({ data: alpha, width, height }, scale);
  const mask = new Uint8Array(small.data.length);
  for (let i = 0; i < mask.length; i++) mask[i] = small.data[i] >= 128 ? 1 : 0;
  return fromMask(mask, small.width, small.height, scale);
}

/**
 * Segmentation directement depuis le masque de travail de la gomme (même taille de travail que segment()) :
 * évite l'aller-retour agrandissement → réduction du masque (plus rapide, contour non lissé deux fois).
 */
export function segmentWork(mask: Uint8Array, w: number, h: number, scale: number): Segmentation {
  const m = new Uint8Array(mask.length);
  for (let i = 0; i < m.length; i++) m[i] = mask[i] ? 1 : 0;
  return fromMask(m, w, h, scale);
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
  /** Vote « dents vers le haut » (geometrie-cle.ts) : score (−1 → 1) et confiance |score| ; absent si non calculé. */
  dents?: { score: number; confiance: number; votes: number[]; inverseParUtilisateur: boolean };
}

/**
 * Repère de la clé en forme de croix latine, pour toute clé plate et toute orientation :
 * X le long de la lame (dos rectiligne, ou axe central pour une clé réversible), orienté vers la
 * pointe ; Y perpendiculaire, orienté vers les entailles, croisant X à l'épaulement (au tiers de
 * la longueur côté tête si l'épaulement n'est pas net).
 */
/**
 * Repère de la clé, Y orienté vers les DENTS : le repère brut (bord droit = dos) est vérifié par le vote géométrique
 * « dents vers le haut » (rugosité, creux, rectitude, épaulement, biseau) ; s'il désigne l'autre bord, Y est inversé.
 * Toute la chaîne (butée, axe X, profil, orientation d'affichage) part ainsi du même côté des dents. Clé retournée par
 * l'utilisateur : Y inversé en plus.
 */
export function keyFrame(seg: Segmentation): KeyFrame | null {
  const f = keyFrameBrut(seg);
  if (!f) return null;
  const pc = profilCle(seg, f);
  const v = pc ? voteDentsHaut(pc) : null;
  const inverse = (v?.cote === -1) !== !!seg.inverserDents;
  const dents = v ? { score: v.score, confiance: Math.abs(v.score), votes: v.votes, inverseParUtilisateur: !!seg.inverserDents } : undefined;
  if (!inverse) return { ...f, dents };
  return { ...f, n: [-f.n[0], -f.n[1]], yMin: -f.yMax, yMax: -f.yMin, dents };
}

function keyFrameBrut(seg: Segmentation): KeyFrame | null {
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
 * Sous-pixel : le sommet du gradient est interpolé par une parabole sur ses deux voisins (pas de 0,25 px), le bord
 * n'est plus arrondi au quart de pixel.
 */
export function refineEdge(gray: Gray, p: Point, nx: number, ny: number, outward: number, inward: number): Point {
  const grad = (t: number) => {
    const x = p[0] + t * nx;
    const y = p[1] + t * ny;
    if (x < 1 || y < 1 || x >= gray.width - 2 || y >= gray.height - 2) return NaN;
    return Math.abs(sample(gray, x + 0.5 * nx, y + 0.5 * ny) - sample(gray, x - 0.5 * nx, y - 0.5 * ny));
  };
  let best = 0;
  let bestT = 0;
  for (let t = -inward; t <= outward; t += 0.25) {
    const gr = grad(t);
    if (gr > best) {
      best = gr;
      bestT = t;
    }
  }
  if (best > 0) {
    // Centre de masse du gradient au-dessus de la moitié du sommet, de part et d'autre (± 1,5 px, sans franchir un
    // creux du gradient) : exact sur un bord flou (rampe où le gradient forme un palier) comme sur un bord net.
    let sw = best - 0.5 * best, st = bestT * sw;
    for (const dir of [-1, 1]) {
      let prev = best;
      for (let k = 1; k <= 6; k++) {
        const t = bestT + dir * 0.25 * k, g = grad(t);
        if (!Number.isFinite(g) || g <= 0.5 * best || g > prev + 1e-9) break;
        (sw += g - 0.5 * best), (st += t * (g - 0.5 * best)), (prev = g);
      }
    }
    bestT = st / sw;
  }
  return [p[0] + bestT * nx, p[1] + bestT * ny];
}

/**
 * Bord affiné en tenant compte d'une ombre ou d'un halo gardés dans le découpage : le long de la direction (nx, ny)
 * orientée vers l’extérieur, on cherche les pics de gradient (≥ 12 % du plus fort, au moins 6 niveaux). On garde le pic le plus INTÉRIEUR
 * dont la bande qui le sépare du bord du découpage (t = 0) est lisse (ombre, halo : peu de texture) ; une rainure ou un
 * reflet du métal, eux, laissent le vrai bord dans cette bande, qui n'est donc pas lisse. Sans bande lisse : pic le plus fort.
 */
export function refineEdgeBehind(gray: Gray, p: Point, nx: number, ny: number, outward: number, inward: number): Point {
  const ts: number[] = [], vs: number[] = [], gs: number[] = [];
  for (let t = -inward; t <= outward; t += 0.5) {
    const x = p[0] + t * nx, y = p[1] + t * ny;
    if (x < 1 || y < 1 || x >= gray.width - 2 || y >= gray.height - 2) continue;
    ts.push(t);
    vs.push(sample(gray, x, y));
    gs.push(Math.abs(sample(gray, x + 0.5 * nx, y + 0.5 * ny) - sample(gray, x - 0.5 * nx, y - 0.5 * ny)));
  }
  if (ts.length < 3) return p;
  const gMax = Math.max(...gs);
  if (gMax < 4) return p;
  const peaks: number[] = [];
  for (let i = 0; i < gs.length; i++) {
    if (gs[i] < Math.max(6, 0.12 * gMax)) continue;
    if ((i > 0 && gs[i - 1] > gs[i]) || (i < gs.length - 1 && gs[i + 1] > gs[i])) continue;
    peaks.push(i);
  }
  const strongest = gs.indexOf(gMax);
  // Gris du fond, juste derrière le bord du découpage (côté extérieur).
  const outside = vs.filter((_, j) => ts[j] > 1.5);
  const bgV = outside.length ? [...outside].sort((a, b) => a - b)[outside.length >> 1] : null;
  const smoothFrom = (i: number) => {
    // Bande entre le pic (exclu, ±1,5 px de transition) et le bord du découpage (t = 0) : écart-type des gris.
    const band: number[] = [];
    for (let j = i + 1; j < ts.length && ts[j] <= 0; j++) if (ts[j] - ts[i] > 1.5) band.push(vs[j]);
    if (band.length < 3) return true; // pic au bord du découpage : rien derrière
    const m = band.reduce((a, b) => a + b, 0) / band.length;
    const sd = Math.sqrt(band.reduce((a, b) => a + (b - m) ** 2, 0) / band.length);
    // Une ombre est plus sombre que le fond : un flanc de métal clair (aussi clair que le fond blanc) n'est pas une
    // ombre à traverser — le bord reste au découpage.
    if (bgV !== null && m > bgV - Math.max(6, 0.1 * gMax)) return false;
    return sd <= Math.max(4, 0.12 * gMax);
  };
  // Du plus intérieur au plus extérieur : premier pic dont la bande vers le bord est lisse.
  // Par défaut : le pic le plus fort, sauf s'il est loin dans le métal alors qu'un pic est au bord du découpage
  // (flanc clair sur fond clair : le bord vrai est au découpage, pas sur la rainure plus contrastée).
  const atEdge = peaks.filter((i) => Math.abs(ts[i]) <= 2).sort((a, b) => gs[b] - gs[a])[0];
  for (const i of [...peaks].sort((a, b) => ts[a] - ts[b])) {
    if (smoothFrom(i)) return [p[0] + ts[i] * nx, p[1] + ts[i] * ny];
  }
  // Aucun pic derrière une vraie ombre : un pic fort loin dans le métal (rainure) n'est pas le bord — on garde le pic
  // au bord du découpage, sinon le bord du découpage lui-même.
  const best = ts[strongest] < -3 ? (atEdge ?? -1) : strongest;
  return best < 0 ? p : [p[0] + ts[best] * nx, p[1] + ts[best] * ny];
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
