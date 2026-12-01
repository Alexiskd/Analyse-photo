import type { Annotation, KeyFrame, Placement, Point, View } from '../types';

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

/** Miroir horizontal (x → −x), appliqué avant la rotation d'affichage. */
const mir = (flip: boolean | undefined, [x, y]: Point): Point => (flip ? [-x, y] : [x, y]);

/** Vue qui montre toute la photo (tournée de `angle`, en miroir si `flip`), centrée dans le cadre. */
export function fitView(imgW: number, imgH: number, cw: number, ch: number, angle = 0, flip = false): View {
  cw = Math.max(100, cw);
  ch = Math.max(100, ch);
  const c = Math.abs(Math.cos(angle)), sn = Math.abs(Math.sin(angle));
  const bw = imgW * c + imgH * sn, bh = imgW * sn + imgH * c;
  const base = Math.min((cw - 20) / bw, (ch - 20) / bh);
  const [mx, my] = rot(angle, mir(flip, [imgW / 2, imgH / 2]));
  return { base, zoom: 1, angle, flip, offset: [cw / 2 - base * mx, ch / 2 - base * my] };
}

export const scaleOf = (v: View) => v.base * v.zoom;
export const toScreen = (v: View, p: Point): Point => {
  const [x, y] = rot(v.angle ?? 0, mir(v.flip, p));
  const s = scaleOf(v);
  return [v.offset[0] + x * s, v.offset[1] + y * s];
};
export const toImage = (v: View, x: number, y: number): Point => {
  const s = scaleOf(v);
  return mir(v.flip, rot(-(v.angle ?? 0), [(x - v.offset[0]) / s, (y - v.offset[1]) / s]));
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
  const [cx, cy] = rot(pl.angle, mir(pl.flip, pl.center));
  return { base: v.base * pl.scale, zoom: v.zoom, angle: pl.angle, flip: pl.flip, offset: [v.offset[0] - s * cx, v.offset[1] - s * cy] };
}

/** Vue commune qui montre toute la photo `img` (avec son placement), centrée. */
export function fitPlaced(img: { width: number; height: number; place?: Placement }, cw: number, ch: number): View {
  const pl = placeOf(img);
  const eff = fitView(img.width, img.height, cw, ch, pl.angle, pl.flip);
  const [cx, cy] = rot(pl.angle, mir(pl.flip, pl.center));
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

/**
 * Axe X posé sur le BAS DE LA TÊTE de la clé (headBottom renvoyé par le serveur), pas sur le bas de l'ombre
 * portée sous la lame ; sans headBottom, bas de la clé (toBottomEdge).
 */
export function toHeadBottom(f: KeyFrame): KeyFrame {
  const hb = f.headBottom;
  if (hb === null || hb === undefined || !Number.isFinite(hb)) return toBottomEdge(f);
  return {
    ...f,
    origin: [f.origin[0] + hb * f.n[0], f.origin[1] + hb * f.n[1]],
    yMax: f.yMax - hb,
    yMin: 0,
  };
}

/**
 * Bas d'un repère posé sur l'axe X (bas de la tête de la clé) : l'extrémité basse (côté Y décroissant) est remplacée
 * par l'intersection du repère (parallèle à Y) avec l'axe X ; l'extrémité haute (contour des entailles) ne bouge pas.
 */
export function bottomOnXAxis(seg: Annotation, f: KeyFrame): Annotation {
  const n = yDir(f);
  const lu = Math.hypot(f.u[0], f.u[1]) || 1;
  const u: Point = [f.u[0] / lu, f.u[1] / lu];
  const base: Point = [f.origin[0] + f.yMin * n[0], f.origin[1] + f.yMin * n[1]];
  const s = parallelToY(seg, n);
  const y = (p: Point) => p[0] * n[0] + p[1] * n[1];
  const hiIdx = y(s[1]) >= y(s[0]) ? 1 : 0;
  const top = s[hiIdx];
  // top + k·n sur la droite (base, u) : (top + k·n − base) · m = 0, m ⟂ u.
  const m: Point = [-u[1], u[0]];
  const den = n[0] * m[0] + n[1] * m[1];
  if (Math.abs(den) < 1e-6) return s;
  const k = ((base[0] - top[0]) * m[0] + (base[1] - top[1]) * m[1]) / den;
  if (k >= -1) return s; // le haut du repère est sous l'axe : repère laissé tel quel
  const bottom: Point = [top[0] + k * n[0], top[1] + k * n[1]];
  return hiIdx ? [bottom, top] : [top, bottom];
}

/**
 * Échelle alignée sur l'inclinaison de l'image affichée : l'axe X devient l'horizontale de l'écran et l'axe Y la
 * verticale (vers le haut), pour le placement d'affichage `angle` (la photo n'est pas tournée). L'origine (cran de
 * butée sur le bas de la tête) est gardée ; la longueur suit la projection de la pointe sur le nouvel axe X.
 */
export function alignFrameToDisplay(f: KeyFrame, angle: number, flip = false): KeyFrame {
  const c = Math.cos(angle), s = Math.sin(angle);
  // Écran = R(angle)·M·photo (M : miroir éventuel) : X écran (1, 0) et Y écran vers le haut (0, −1), ramenés dans la
  // photo par M·R(−angle).
  const u: Point = mir(flip, [c, -s]);
  const n: Point = mir(flip, [-s, -c]);
  const lu = Math.hypot(f.u[0], f.u[1]) || 1, ln = Math.hypot(f.n[0], f.n[1]) || 1;
  const fu: Point = [f.u[0] / lu, f.u[1] / lu], fn: Point = [f.n[0] / ln, f.n[1] / ln];
  const at = (x: number, y: number): Point => [f.origin[0] + x * fu[0] + y * fn[0], f.origin[1] + x * fu[1] + y * fn[1]];
  const corners = [at(f.xMin, f.yMin), at(f.xMax, f.yMin), at(f.xMin, f.yMax), at(f.xMax, f.yMax)];
  const px = (p: Point) => (p[0] - f.origin[0]) * u[0] + (p[1] - f.origin[1]) * u[1];
  const py = (p: Point) => (p[0] - f.origin[0]) * n[0] + (p[1] - f.origin[1]) * n[1];
  const tip = px(at(f.xMax, 0));
  return {
    ...f,
    u,
    n,
    xMin: Math.min(...corners.map(px)),
    xMax: tip,
    yMin: Math.min(0, ...corners.map(py)),
    yMax: Math.max(...corners.map(py)),
    lengthPx: tip,
  };
}

/** Direction de l'axe Y (unitaire) ; sans axes, la verticale de la photo. */
export function yDir(f: KeyFrame | null | undefined): Point {
  if (!f) return [0, -1];
  const l = Math.hypot(f.n[0], f.n[1]) || 1;
  return [f.n[0] / l, f.n[1] / l];
}

/** Repère parallèle à l'axe Y, ancré au premier point : le second point est projeté sur la droite (a, Y). */
export function alongY(a: Point, b: Point, n: Point): Annotation {
  const d = (b[0] - a[0]) * n[0] + (b[1] - a[1]) * n[1];
  return [a, [a[0] + d * n[0], a[1] + d * n[1]]];
}

/** Repère redressé parallèle à l'axe Y autour de son milieu (longueur projetée sur Y). */
export function parallelToY(seg: Annotation, n: Point): Annotation {
  const c: Point = [(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2];
  const t = (p: Point) => (p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1];
  const at = (k: number): Point => [c[0] + k * n[0], c[1] + k * n[1]];
  return [at(t(seg[0])), at(t(seg[1]))];
}

/**
 * Allonge (px > 0) ou raccourcit (px < 0) un repère par son extrémité haute (côté Y croissant)
 * ou basse, le long de l'axe Y. La longueur ne descend pas sous minPx.
 */
export function extendAlongY(seg: Annotation, n: Point, end: 'haut' | 'bas', px: number, minPx = 1): Annotation {
  const s = parallelToY(seg, n);
  const y0 = s[0][0] * n[0] + s[0][1] * n[1], y1 = s[1][0] * n[0] + s[1][1] * n[1];
  const top = y1 >= y0 ? 1 : 0;
  const len = Math.abs(y1 - y0);
  const step = Math.max(px, minPx - len);
  const k = end === 'haut' ? top : 1 - top;
  const sign = end === 'haut' ? 1 : -1;
  const out: Annotation = [s[0], s[1]];
  out[k] = [s[k][0] + sign * step * n[0], s[k][1] + sign * step * n[1]];
  return out;
}

/** Hauteur d'un repère créé (px) : largeur de lame du repère, sinon 5 mm. */
function markerHeightPx(f: KeyFrame, mmPerPx: number): number {
  return f.yMax > f.yMin && f.yMax - f.yMin > 1 ? f.yMax - f.yMin : 5 / mmPerPx;
}

/** Repère « Butée » : au cran de butée (X = 0), parallèle à Y, du bas de la clé sur sa hauteur (ou heightPx). */
export const buteeHeightPx = (f: KeyFrame, mmPerPx: number) => markerHeightPx(f, mmPerPx);
export function buteeMarker(f: KeyFrame, mmPerPx: number, heightPx?: number): Annotation {
  const n = yDir(f);
  const hgt = heightPx && heightPx > 0 ? heightPx : markerHeightPx(f, mmPerPx);
  const a: Point = [f.origin[0] + f.yMin * n[0], f.origin[1] + f.yMin * n[1]];
  return [a, [a[0] + hgt * n[0], a[1] + hgt * n[1]]];
}

/**
 * Repères créés à partir des écarts saisis (mm) : le premier à gaps[0] du cran de butée le long de X,
 * chacun des suivants à gaps[k] du précédent ; tous parallèles à Y, de la même hauteur que la butée.
 */
export function markersFromGaps(f: KeyFrame, mmPerPx: number, gapsMm: number[]): Annotation[] {
  const [a0, b0] = buteeMarker(f, mmPerPx);
  const lu = Math.hypot(f.u[0], f.u[1]) || 1;
  const u: Point = [f.u[0] / lu, f.u[1] / lu];
  const out: Annotation[] = [];
  let x = 0;
  for (const g of gapsMm) {
    x += g / mmPerPx;
    out.push([
      [a0[0] + x * u[0], a0[1] + x * u[1]],
      [b0[0] + x * u[0], b0[1] + x * u[1]],
    ]);
  }
  return out;
}

/**
 * Axe Y passant par le point placé sur le cran de butée : l'origine glisse le long de X (bord bas de la lame)
 * jusqu'à la projection du point ; la pointe ne bouge pas, la longueur cran → pointe suit.
 */
export function originAt(f: KeyFrame, p: Point): KeyFrame {
  const lu = Math.hypot(f.u[0], f.u[1]) || 1;
  const u: Point = [f.u[0] / lu, f.u[1] / lu];
  const d = (p[0] - f.origin[0]) * u[0] + (p[1] - f.origin[1]) * u[1];
  return {
    ...f,
    origin: [f.origin[0] + d * u[0], f.origin[1] + d * u[1]],
    xMin: f.xMin - d,
    xMax: f.xMax - d,
    lengthPx: f.lengthPx - d,
  };
}

/** Repère tracé avec son libellé (affiché au bout du segment). */
export interface Guide {
  seg: Annotation;
  label: string;
}

/**
 * Repères à angle droit du repère « 0 · Butée » (donc parallèles à l'axe X, la longueur de la clé), du cran à la pointe :
 * - côté dents : tangent à la dent la plus haute (hauteur maximale du contour des entailles du profil dense) ;
 * - côté plat : sur le dos de la lame (bord bas du découpage), opposé aux dents.
 * Les hauteurs sont lues sur le profil dense de la photo (lissé par médiane glissante pour écarter un pixel isolé),
 * elles s'adaptent donc à n'importe quelle image. `mmPerPxY` donne les hauteurs en mm ; sinon elles restent en px.
 */
export function teethAndFlatGuides(
  f: KeyFrame,
  lines: { x: number; base: Point; heightPx: number }[],
  mmPerPxY?: number | null,
  _double = false,
  /** Lignes des deux bords calculées par le serveur (dix sous-outils, point isolé écarté) ; sinon maximum / minimum. */
  niveaux?: { haut: number; bas: number } | null,
): Guide[] {
  if (lines.length < 3) return [];
  const lu = Math.hypot(f.u[0], f.u[1]) || 1;
  const u: Point = [f.u[0] / lu, f.u[1] / lu];
  // n : normale exacte de X, orientée vers les entailles (comme le repère « Butée »).
  const n0 = yDir(f);
  const side = -u[1] * n0[0] + u[0] * n0[1] >= 0 ? 1 : -1;
  const n: Point = [-u[1] * side, u[0] * side];
  const med = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
  const r = Math.min(2, (lines.length - 1) >> 1);
  const smooth = (v: number[]) => v.map((_, i) => med(v.slice(Math.max(0, i - r), i + r + 1)));
  const heights = smooth(lines.map((l) => l.heightPx));
  const bases = smooth(lines.map((l) => (l.base[0] - f.origin[0]) * n[0] + (l.base[1] - f.origin[1]) * n[1]));
  // Dent la plus haute : cherchée hors de la zone du cran (6 % après la butée, où la retombée de l'épaulement est plus
  // haute que les dents) et hors du biseau de la pointe (3 % avant la pointe).
  const i0 = Math.min(heights.length - 1, Math.ceil(heights.length * 0.06)), i1 = Math.max(i0 + 1, Math.floor(heights.length * 0.97));
  const top = niveaux ? niveaux.haut : Math.max(...heights.slice(i0, i1));
  // Sans niveaux du serveur : côté bas = dos de la LAME (médiane des pieds hors tête et pointe), jamais le bas de la tête.
  const flat = niveaux ? niveaux.bas : med(bases.slice(i0, i1));
  // Barres toujours entre la butée (X = 0) et la pointe (X = xMax).
  const x0 = 0, x1 = f.xMax > 0 ? f.xMax : lines[lines.length - 1].x;
  const at = (x: number, y: number): Point => [f.origin[0] + x * u[0] + y * n[0], f.origin[1] + x * u[1] + y * n[1]];
  const fmt = (y: number) => (mmPerPxY && mmPerPxY > 0 ? `${(Math.round(y * mmPerPxY * 100) / 100).toFixed(2)} mm` : `${Math.round(y)} px`);
  return [
    // Double profil : deux bords à dent ; chaque ligne passe par la dent la plus haute de son bord.
    { seg: [at(x0, top), at(x1, top)], label: `Côté haut lame · ${fmt(top - flat)}` },
    { seg: [at(x0, flat), at(x1, flat)], label: 'Côté bas lame · 0' },
  ];
}

/**
 * Barre (côté haut / bas lame) ramenée entre la butée et la pointe : même droite, extrémités posées à X = 0 (butée) et
 * X = xMax (pointe) du repère de l'échelle. Une barre réduite à un point (ou perpendiculaire à X) garde sa hauteur.
 */
export function entreButeePointe(seg: [Point, Point], f: KeyFrame): [Point, Point] {
  const lu = Math.hypot(f.u[0], f.u[1]) || 1;
  const u: Point = [f.u[0] / lu, f.u[1] / lu];
  const n = yDir(f);
  const o = f.origin;
  const sx = (p: Point) => (p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1];
  const ty = (p: Point) => (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1];
  const [s0, s1] = [sx(seg[0]), sx(seg[1])], [t0, t1] = [ty(seg[0]), ty(seg[1])];
  const t = (x: number) => (Math.abs(s1 - s0) < 1e-6 ? (t0 + t1) / 2 : t0 + ((t1 - t0) * (x - s0)) / (s1 - s0));
  const xMax = f.xMax > 0 ? f.xMax : Math.max(s0, s1);
  const at = (x: number, y: number): Point => [o[0] + x * u[0] + y * n[0], o[1] + x * u[1] + y * n[1]];
  return [at(0, t(0)), at(xMax, t(xMax))];
}
