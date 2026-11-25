import type { Annotation, Axes, Point } from '../types';

/**
 * Profondeur d'un repère dans les axes X,Y (en mm) : distance de son extrémité la plus haute à l'axe X, c'est-à-dire
 * au bas de la clé (axe X parallèle au dos de la lame), mesurée perpendiculairement (le long de Y).
 * null sans échelle en mm.
 */
export function depthMm([a, b]: Annotation, axes: Axes | null | undefined): number | null {
  if (!axes || axes.unit === 'px' || !(axes.mmPerPx > 0)) return null;
  const { origin, n } = axes.frame;
  const y = (p: Point) => (p[0] - origin[0]) * n[0] + (p[1] - origin[1]) * n[1];
  return Math.max(y(a), y(b)) * axes.mmPerPx;
}

/** Position X d'un repère (en mm, depuis l'origine des axes) : milieu du repère projeté sur l'axe X. */
export function positionMm([a, b]: Annotation, axes: Axes | null | undefined): number | null {
  if (!axes || axes.unit === 'px' || !(axes.mmPerPx > 0)) return null;
  const { origin, u } = axes.frame;
  const m: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return ((m[0] - origin[0]) * u[0] + (m[1] - origin[1]) * u[1]) * axes.mmPerPx;
}

export const mm3 = (v: number) => v.toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

/**
 * Écart entre deux repères parallèles (en px) : distance perpendiculaire entre leurs droites, mesurée le long
 * de la normale au repère courant. prev = null : écart avec la butée (droite Y passant par l'origine des axes).
 */
export function gapPx(cur: Annotation, prev: Annotation | null, origin: Point): number {
  const [a, b] = cur;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = Math.hypot(dx, dy);
  if (l < 1e-9) return 0;
  const m: Point = [-dy / l, dx / l];
  const mid = (s: Annotation): Point => [(s[0][0] + s[1][0]) / 2, (s[0][1] + s[1][1]) / 2];
  const c = mid(cur);
  const q = prev ? mid(prev) : origin;
  return Math.abs((c[0] - q[0]) * m[0] + (c[1] - q[1]) * m[1]);
}

/** Écart (mm) entre le repère i et le précédent (le premier : avec la butée) ; null sans échelle en mm. */
export function gapMm(annotations: Annotation[], i: number, axes: Axes | null | undefined): number | null {
  if (!axes || axes.unit === 'px' || !(axes.mmPerPx > 0)) return null;
  return gapPx(annotations[i], i === 0 ? null : annotations[i - 1], axes.frame.origin) * axes.mmPerPx;
}
