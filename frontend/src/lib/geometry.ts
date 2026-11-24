import type { KeyFrame, Point, View } from '../types';

export const COIN_MM = 25.75;

export const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Garde-fou de cohérence, PAS une preuve d'identification de pièce. */
export function validDiameter(diameter: number | null, width: number, height: number): boolean {
  if (diameter == null || !Number.isFinite(diameter)) return false;
  const m = Math.min(width, height);
  return Math.max(15, 0.025 * m) <= diameter && diameter <= 0.35 * m;
}

/** Même convention que la v2.5 : (h-1-y, x) en sens horaire, (y, w-1-x) sinon. */
export function rotatePoint(p: Point, width: number, height: number, clockwise: boolean): Point {
  const [x, y] = p;
  return clockwise ? [height - 1 - y, x] : [y, width - 1 - x];
}

export function fitView(imgW: number, imgH: number, cw: number, ch: number): View {
  cw = Math.max(100, cw);
  ch = Math.max(100, ch);
  const base = Math.min((cw - 20) / imgW, (ch - 20) / imgH);
  return { base, zoom: 1, offset: [(cw - imgW * base) / 2, (ch - imgH * base) / 2] };
}

export const scaleOf = (v: View) => v.base * v.zoom;
export const toScreen = (v: View, p: Point): Point => [v.offset[0] + p[0] * scaleOf(v), v.offset[1] + p[1] * scaleOf(v)];
export const toImage = (v: View, x: number, y: number): Point => [(x - v.offset[0]) / scaleOf(v), (y - v.offset[1]) / scaleOf(v)];

export function zoomAt(v: View, x: number, y: number, factor: number): View {
  const zoom = Math.max(0.25, Math.min(16, v.zoom * factor));
  const ratio = zoom / v.zoom;
  return { ...v, zoom, offset: [x - (x - v.offset[0]) * ratio, y - (y - v.offset[1]) * ratio] };
}

/**
 * Axe X collé au bord bas de la clé détourée, selon son orientation : droite parallèle à la lame qui
 * touche le point le plus bas de toute la clé (côté opposé aux entailles). Toute la clé est au-dessus.
 */
export function toBottomEdge(f: KeyFrame): KeyFrame {
  // Bord BAS à l'écran (y le plus grand), quel que soit le côté des entailles : l'axe X y est posé,
  // parallèle à la clé (direction u), et Y monte vers la clé.
  const yAtMin = f.origin[1] + f.yMin * f.n[1];
  const yAtMax = f.origin[1] + f.yMax * f.n[1];
  if (yAtMax > yAtMin) {
    // Le bas est du côté yMax : on retourne n pour que Y monte vers la clé.
    return {
      ...f,
      origin: [f.origin[0] + f.yMax * f.n[0], f.origin[1] + f.yMax * f.n[1]],
      n: [-f.n[0], -f.n[1]],
      yMin: 0,
      yMax: f.yMax - f.yMin,
    };
  }
  return {
    ...f,
    origin: [f.origin[0] + f.yMin * f.n[0], f.origin[1] + f.yMin * f.n[1]],
    yMax: f.yMax - f.yMin,
    yMin: 0,
  };
}
