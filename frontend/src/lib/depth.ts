import type { Annotation, Axes, Point } from '../types';

/**
 * Profondeur d'un repère dans les axes X,Y (en mm) : distance de son extrémité la plus haute à l'axe X, c'est-à-dire
 * au bas de la clé (axe X parallèle au dos de la lame), mesurée perpendiculairement (le long de Y).
 * null sans échelle en mm.
 */
export function depthMm([a, b]: Annotation, axes: Axes | null | undefined): number | null {
  if (!axes || axes.unit === 'px' || !(axes.mmPerPx > 0)) return null;
  const { origin, n } = axes.frame;
  const ln = Math.hypot(n[0], n[1]) || 1;
  const y = (p: Point) => ((p[0] - origin[0]) * n[0] + (p[1] - origin[1]) * n[1]) / ln;
  // Échelle Y : hauteur de la lame (côté bas lame → côté haut lame), sinon l'échelle des axes.
  return Math.max(y(a), y(b)) * (axes.mmPerPxY ?? axes.mmPerPx);
}

/** Position X d'un repère (en mm, depuis l'origine des axes) : milieu du repère projeté sur l'axe X. */
export function positionMm([a, b]: Annotation, axes: Axes | null | undefined): number | null {
  if (!axes || axes.unit === 'px' || !(axes.mmPerPx > 0)) return null;
  const { origin, u } = axes.frame;
  const lu = Math.hypot(u[0], u[1]) || 1;
  const m: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return (((m[0] - origin[0]) * u[0] + (m[1] - origin[1]) * u[1]) / lu) * axes.mmPerPx;
}

export const mm3 = (v: number) => v.toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

/**
 * Écart du repère n (en px) : distance de son milieu à la droite du repère n − 1, mesurée sur la perpendiculaire
 * au repère n − 1. Repère 0 = butée : droite parallèle à Y passant par l'origine des axes (prev = null, yDir donné).
 */
export function gapPx(cur: Annotation, prev: Annotation | null, origin: Point, yDir: Point = [0, -1]): number {
  const mid = (s: Annotation): Point => [(s[0][0] + s[1][0]) / 2, (s[0][1] + s[1][1]) / 2];
  // Direction du repère n − 1 (butée : axe Y), puis sa perpendiculaire.
  const d: Point = prev ? [prev[1][0] - prev[0][0], prev[1][1] - prev[0][1]] : yDir;
  const l = Math.hypot(d[0], d[1]);
  if (l < 1e-9) return 0;
  const m: Point = [-d[1] / l, d[0] / l];
  const c = mid(cur);
  const q = prev ? mid(prev) : origin;
  return Math.abs((c[0] - q[0]) * m[0] + (c[1] - q[1]) * m[1]);
}

/** Écart (mm) du repère i + 1 avec le repère précédent (repère 0 = butée) ; null sans échelle en mm. */
export function gapMm(annotations: Annotation[], i: number, axes: Axes | null | undefined): number | null {
  if (!axes || axes.unit === 'px' || !(axes.mmPerPx > 0)) return null;
  return gapPx(annotations[i], i === 0 ? null : annotations[i - 1], axes.frame.origin, axes.frame.n) * axes.mmPerPx;
}
