/**
 * Ébauche de la clé plate : dimensions, contour et échelle (fournie, ou page du catalogue en taille réelle).
 * Aucune identification de référence commerciale : uniquement ce qui est mesuré sur la photo.
 */
import { Point } from '../analysis.types';
import { KeyFrame, Segmentation, keyFrame } from '../mesure/segmentation';

export interface BlankScale {
  mmPerPx: number | null;
  /** 'client' = échelle fournie (saisie ou page du catalogue), 'piece' = ancienne valeur (plus utilisée), null = aucune. */
  source: 'piece' | 'client' | null;
  coinDiameterPx: number | null;
}

export interface Blank {
  scale: BlankScale;
  frame: KeyFrame;
  dimensions: {
    lengthPx: number;
    bladeLengthPx: number;
    bladeWidthPx: number;
    headWidthPx: number;
    lengthMm: number | null;
    bladeLengthMm: number | null;
    bladeWidthMm: number | null;
    headWidthMm: number | null;
  };
  /** Rectangle englobant de la clé en pixels de la photo : [x, y, largeur, hauteur]. */
  bbox: [number, number, number, number];
  outline: {
    /** Contour en pixels de la photo originale. */
    px: Point[];
    /** Contour dans le repère X,Y de la clé (origine à l'épaulement), en mm si l'échelle est connue. */
    mm: Point[] | null;
  };
}

const DIRS: Array<[number, number]> = [
  [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1],
];

/** Suivi de contour (voisinage de Moore) d'une composante, en pixels de travail. */
export function traceContour(labels: Int32Array, w: number, h: number, id: number): Point[] {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && labels[y * w + x] === id;
  let start = -1;
  for (let i = 0; i < labels.length; i++) if (labels[i] === id) { start = i; break; }
  if (start < 0) return [];
  const sx = start % w;
  const sy = (start - sx) / w;
  const out: Point[] = [[sx, sy]];
  let [cx, cy] = [sx, sy];
  let back = 0; // le voisin ouest du premier pixel (balayage ligne par ligne) est du fond
  const limit = labels.length * 4;
  for (let n = 0; n < limit; n++) {
    let found = -1;
    for (let k = 1; k <= 8; k++) {
      const d = (back + k) % 8;
      if (at(cx + DIRS[d][0], cy + DIRS[d][1])) { found = d; break; }
    }
    if (found < 0) break; // pixel isolé
    const prev = (found + 7) % 8;
    const bx = cx + DIRS[prev][0];
    const by = cy + DIRS[prev][1];
    cx += DIRS[found][0];
    cy += DIRS[found][1];
    back = DIRS.findIndex(([dx, dy]) => dx === bx - cx && dy === by - cy);
    if (cx === sx && cy === sy) break;
    out.push([cx, cy]);
  }
  return out;
}

/** Simplification de Douglas-Peucker (itérative) d'une polyligne ouverte. */
export function simplify(pts: Point[], eps: number): Point[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    let best = -1;
    let bestD = eps;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len;
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best > 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const median = (v: number[]) => {
  const a = [...v].sort((x, y) => x - y);
  return a.length ? a[Math.floor(a.length / 2)] : 0;
};

export function extractBlank(seg: Segmentation, scale: BlankScale): Blank | null {
  const frame = keyFrame(seg);
  if (!frame) return null;
  const { width: w, height: h, labels, scale: s } = seg;
  const id = frame.componentId;
  const toFull = (x: number, y: number): Point => [(x + 0.5) / s - 0.5, (y + 0.5) / s - 0.5];
  const toFrame = (p: Point): Point => {
    const dx = p[0] - frame.origin[0];
    const dy = p[1] - frame.origin[1];
    return [dx * frame.u[0] + dy * frame.u[1], dx * frame.n[0] + dy * frame.n[1]];
  };

  // Largeurs par tranche de 1 px (photo originale) le long de X.
  const lo = new Map<number, number>();
  const hi = new Map<number, number>();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== id) continue;
    const px = i % w;
    const py = (i - px) / w;
    const full = toFull(px, py);
    x0 = Math.min(x0, full[0]); y0 = Math.min(y0, full[1]);
    x1 = Math.max(x1, full[0]); y1 = Math.max(y1, full[1]);
    const [X, Y] = toFrame(full);
    const k = Math.round(X);
    lo.set(k, Math.min(lo.get(k) ?? Infinity, Y));
    hi.set(k, Math.max(hi.get(k) ?? -Infinity, Y));
  }
  const widthAt = (k: number) => (lo.has(k) ? hi.get(k)! - lo.get(k)! : 0);
  const blade: number[] = [];
  const head: number[] = [];
  for (const k of lo.keys()) {
    if (k >= frame.xMax * 0.2 && k <= frame.xMax * 0.9) blade.push(widthAt(k));
    if (k < 0) head.push(widthAt(k));
  }
  const bladeWidthPx = median(blade) + 1 / s;
  const headWidthPx = (head.length ? Math.max(...head) : bladeWidthPx) + 1 / s;
  const mm = scale.mmPerPx;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const inMm = (v: number) => (mm ? r2(v * mm) : null);

  const contour = simplify(traceContour(labels, w, h, id), 0.75).map(([x, y]) => toFull(x, y));
  const px = contour.map(([x, y]): Point => [r2(x), r2(y)]);
  return {
    scale,
    frame,
    dimensions: {
      lengthPx: r2(frame.lengthPx),
      bladeLengthPx: r2(frame.xMax),
      bladeWidthPx: r2(bladeWidthPx),
      headWidthPx: r2(headWidthPx),
      lengthMm: inMm(frame.lengthPx),
      bladeLengthMm: inMm(frame.xMax),
      bladeWidthMm: inMm(bladeWidthPx),
      headWidthMm: inMm(headWidthPx),
    },
    bbox: [Math.floor(x0), Math.floor(y0), Math.ceil(x1 - x0) + 1, Math.ceil(y1 - y0) + 1],
    outline: {
      px,
      mm: mm ? contour.map((p) => toFrame(p).map((v) => Math.round(v * mm * 1000) / 1000) as Point) : null,
    },
  };
}
