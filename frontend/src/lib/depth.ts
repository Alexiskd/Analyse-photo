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
