import type { KeyFrame, Placement, Point, View } from '../types';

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

/** Rotation d'un vecteur de `angle` radians (sens horaire à l'écran, y vers le bas). */
const rot = (angle: number, [x, y]: Point): Point => {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [x * c - y * s, x * s + y * c];
};

/** Vue qui montre toute la photo (tournée de `angle`), centrée dans le cadre. */
export function fitView(imgW: number, imgH: number, cw: number, ch: number, angle = 0): View {
  cw = Math.max(100, cw);
  ch = Math.max(100, ch);
  const c = Math.abs(Math.cos(angle)), sn = Math.abs(Math.sin(angle));
  const bw = imgW * c + imgH * sn, bh = imgW * sn + imgH * c;
  const base = Math.min((cw - 20) / bw, (ch - 20) / bh);
  const [mx, my] = rot(angle, [imgW / 2, imgH / 2]);
  return { base, zoom: 1, angle, offset: [cw / 2 - base * mx, ch / 2 - base * my] };
}

export const scaleOf = (v: View) => v.base * v.zoom;
export const toScreen = (v: View, p: Point): Point => {
  const [x, y] = rot(v.angle ?? 0, p);
  const s = scaleOf(v);
  return [v.offset[0] + x * s, v.offset[1] + y * s];
};
export const toImage = (v: View, x: number, y: number): Point => {
  const s = scaleOf(v);
  return rot(-(v.angle ?? 0), [(x - v.offset[0]) / s, (y - v.offset[1]) / s]);
};

/** Placement par défaut : photo telle quelle, centrée sur son milieu. */
export const placeOf = (img: { width: number; height: number; place?: Placement }): Placement =>
  img.place ?? { angle: 0, scale: 1, center: [img.width / 2, img.height / 2] };

/**
 * Vue effective d'une photo : la vue commune (partagée par recto et verso, c'est elle que l'on zoome et déplace)
 * composée avec le placement de la photo. Écran = offset + base·zoom·échelle · R(angle) · (p − centre).
 */
export function placed(v: View, pl?: Placement | null): View {
  if (!pl) return v;
  const s = scaleOf(v) * pl.scale;
  const [cx, cy] = rot(pl.angle, pl.center);
  return { base: v.base * pl.scale, zoom: v.zoom, angle: pl.angle, offset: [v.offset[0] - s * cx, v.offset[1] - s * cy] };
}

/** Vue commune qui montre toute la photo `img` (avec son placement), centrée. */
export function fitPlaced(img: { width: number; height: number; place?: Placement }, cw: number, ch: number): View {
  const pl = placeOf(img);
  const eff = fitView(img.width, img.height, cw, ch, pl.angle);
  const [cx, cy] = rot(pl.angle, pl.center);
  return { base: eff.base / pl.scale, zoom: 1, offset: [eff.offset[0] + eff.base * cx, eff.offset[1] + eff.base * cy] };
}

export function zoomAt(v: View, x: number, y: number, factor: number): View {
  const zoom = Math.max(0.25, Math.min(16, v.zoom * factor));
  const ratio = zoom / v.zoom;
  return { ...v, zoom, offset: [x - (x - v.offset[0]) * ratio, y - (y - v.offset[1]) * ratio] };
}

/**
 * Axe X collé au dos de la lame (côté opposé aux entailles), parallèle à la clé : n reste orienté vers les
 * entailles. L'affichage tournant toujours les dents au nord, ce bord est le bas de la clé à l'écran.
 */
export function toBottomEdge(f: KeyFrame): KeyFrame {
  return {
    ...f,
    origin: [f.origin[0] + f.yMin * f.n[0], f.origin[1] + f.yMin * f.n[1]],
    yMax: f.yMax - f.yMin,
    yMin: 0,
  };
}
