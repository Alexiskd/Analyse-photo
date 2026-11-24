/**
 * Détourage de la clé (suppression du fond) et accrochage des repères au contour, sans IA.
 * Le fond (papier, table) est modélisé localement ; tout ce qui s'en écarte nettement est du métal.
 */
import { Gray, canny, medianBlur5, resizeArea, rgbToGray, sobel } from './vision';
import { Point } from './analysis.types';

export interface Component {
  id: number;
  area: number;
  /** Centre et axe principal (direction de la lame) en pixels de travail. */
  cx: number;
  cy: number;
  ux: number;
  uy: number;
  extent: number;
}

export interface Segmentation {
  width: number;
  height: number;
  /** Rapport taille de travail / taille originale (≤ 1). */
  scale: number;
  /** 0 = fond, sinon numéro de composante (objet). */
  labels: Int32Array;
  components: Component[];
}

const WORK_EDGE = 1200;
const EDGE_LOW = 40;
const EDGE_HIGH = 100;
const grayOf = rgbToGray;

/** Dilatation (max) ou érosion (min) carrée de rayon r, séparable. */
function morph(src: Uint8Array, w: number, h: number, r: number, dilate: boolean): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const pick = dilate ? (a: number, b: number) => (a | b) : (a: number, b: number) => (a & b);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let k = -r; k <= r; k++) {
        const xx = x + k;
        v = pick(v, xx < 0 || xx >= w ? (dilate ? 0 : 1) : src[y * w + xx]);
      }
      tmp[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let k = -r; k <= r; k++) {
        const yy = y + k;
        v = pick(v, yy < 0 || yy >= h ? (dilate ? 0 : 1) : tmp[yy * w + x]);
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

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

export function segment(rgb: Uint8Array, width: number, height: number): Segmentation {
  const scale = Math.min(1, WORK_EDGE / Math.max(width, height));

  // Contours nets (Canny) : le bord du métal est franc, celui de l'ombre portée est flou.
  // On les referme, on remplit l'intérieur, puis on érode pour revenir au bord exact.
  const gray = medianBlur5(resizeArea(grayOf(rgb, width, height), scale));
  const w = gray.width;
  const h = gray.height;
  const n = w * h;
  const grad = sobel(gray);
  const edges = canny(gray, EDGE_LOW, EDGE_HIGH, grad);
  const r = Math.max(2, Math.round(Math.min(w, h) * 0.004));
  let mask: Uint8Array = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = edges[i] ? 1 : 0;
  mask = morph(mask, w, h, r, true);
  const holes = label(mask, w, h, 0, false);
  for (let i = 0; i < n; i++) {
    const l = holes.labels[i];
    if (l && !holes.touchesBorder[l]) mask[i] = 1;
  }
  mask = morph(mask, w, h, r, false);
  // Ouverture : retire les traits fins isolés (fibres du papier, poussières).
  mask = morph(morph(mask, w, h, 1, false), w, h, 1, true);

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
    components.push({ id, area, cx, cy, ux: Math.cos(angle), uy: Math.sin(angle), extent: Math.hypot(s.x1 - s.x0, s.y1 - s.y0) });
  });
  for (const c of components) {
    const axis = straightEdgeAxis(objs.labels, w, h, c);
    if (axis) [c.ux, c.uy] = axis;
  }
  return { width: w, height: h, scale, labels: objs.labels, components };
}

/**
 * Direction du plus long bord rectiligne du contour (dos de la lame d'une clé plate), par RANSAC.
 * Renvoie null si aucun segment droit assez long (pièce, objet rond).
 */
function straightEdgeAxis(labels: Int32Array, w: number, h: number, c: Component): [number, number] | null {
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
    let count = 0;
    for (let k = 0; k < m; k++) if (Math.abs(-(xs[k] - xs[a]) * uy + (ys[k] - ys[a]) * ux) <= 1) count++;
    if (count > best) {
      best = count;
      bestLine = [xs[a], ys[a], ux, uy];
    }
  }
  if (!bestLine || best < c.extent * 0.25) return null;
  // Ajustement final (ACP) sur les points du segment retenu.
  const [x0, y0, ux, uy] = bestLine;
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let k = 0; k < m; k++) {
    if (Math.abs(-(xs[k] - x0) * uy + (ys[k] - y0) * ux) > 1) continue;
    n++; sx += xs[k]; sy += ys[k]; sxx += xs[k] ** 2; syy += ys[k] ** 2; sxy += xs[k] * ys[k];
  }
  const mx = sx / n;
  const my = sy / n;
  const angle = 0.5 * Math.atan2(2 * (sxy / n - mx * my), sxx / n - mx * mx - (syy / n - my * my));
  return [Math.cos(angle), Math.sin(angle)];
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
