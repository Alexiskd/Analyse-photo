import type { Annotation, Axes, DenseProfile, Point } from '../types';

/** Élément de la clé mis en cause par une règle non respectée. */
export type ElementCle = 'tete' | 'lame' | 'butee';

export interface ErreurGeometrie {
  element: ElementCle;
  /** Règle non respectée, en clair. */
  regle: string;
  /** Écart mesuré (degrés ou px) et tolérance. */
  ecart: number;
  tolerance: number;
  unite: '°' | 'px' | '%';
}

/**
 * Objet d'erreur du contrôle géométrique : les résultats restent affichés, mais chaque règle non respectée est listée
 * avec l'élément de la clé (tête, lame, butée) probablement mal détecté.
 */
export interface ControleGeometrie {
  ok: boolean;
  erreurs: ErreurGeometrie[];
  /** Éléments mis en cause (sans doublon). */
  elements: ElementCle[];
}

export const TOLERANCES = { angleDeg: 1, decalagePx: 2, hauteurButee: 0.85, confianceButee: 0.5 };

const dir = (s: Annotation): Point => {
  const dx = s[1][0] - s[0][0], dy = s[1][1] - s[0][1];
  const l = Math.hypot(dx, dy) || 1;
  return [dx / l, dy / l];
};
/** Angle (degrés, 0 à 90) entre deux directions, sans tenir compte du sens. */
const angle = (a: Point, b: Point) => (Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1]))) * 180) / Math.PI;

/**
 * Règles de la clé bien placée :
 * - haut tête ∥ bas tête (tête) ;
 * - bas tête ∥ axe X de l'échelle ∥ côté bas lame (tête, lame) ;
 * - axe X de l'échelle confondu avec le bas tête (tête) ;
 * - butée sur l'épaulement : trouvée avec confiance, et clé au moins aussi haute que la lame au cran (butée).
 */
export function controlerGeometrie(p: {
  axes: Axes | null;
  teteHaut: Annotation | null;
  teteBas: Annotation | null;
  /** Barre « Côté bas lame ». */
  basLame: Annotation | null;
  /** Barre « Côté haut lame ». */
  hautLame: Annotation | null;
  dense: DenseProfile | null;
  butee: { trouvee: boolean; confiance: number } | null;
}): ControleGeometrie | null {
  const { axes } = p;
  if (!axes) return null;
  const f = axes.frame;
  const lu = Math.hypot(f.u[0], f.u[1]) || 1;
  const u: Point = [f.u[0] / lu, f.u[1] / lu];
  const side = -u[1] * f.n[0] + u[0] * f.n[1] >= 0 ? 1 : -1;
  const n: Point = [-u[1] * side, u[0] * side];
  const erreurs: ErreurGeometrie[] = [];
  const T = TOLERANCES;
  const regleAngle = (element: ElementCle, regle: string, a: Point, b: Point) => {
    const e = angle(a, b);
    if (e > T.angleDeg) erreurs.push({ element, regle, ecart: Math.round(e * 10) / 10, tolerance: T.angleDeg, unite: '°' });
  };
  if (p.teteHaut && p.teteBas) regleAngle('tete', 'Haut tête et bas tête non parallèles', dir(p.teteHaut), dir(p.teteBas));
  if (p.teteBas) {
    regleAngle('tete', 'Bas tête non aligné sur l’axe X de l’échelle', dir(p.teteBas), u);
    // Axe X dessiné : origine + decalageX le long de Y ; distance du milieu du bas tête à cette droite.
    const o: Point = [f.origin[0] + (axes.decalageX ?? 0) * n[0], f.origin[1] + (axes.decalageX ?? 0) * n[1]];
    const m: Point = [(p.teteBas[0][0] + p.teteBas[1][0]) / 2, (p.teteBas[0][1] + p.teteBas[1][1]) / 2];
    const d = Math.abs((m[0] - o[0]) * n[0] + (m[1] - o[1]) * n[1]);
    if (d > T.decalagePx) erreurs.push({ element: 'tete', regle: 'Axe X de l’échelle non confondu avec le bas tête', ecart: Math.round(d * 10) / 10, tolerance: T.decalagePx, unite: 'px' });
  }
  if (p.basLame) regleAngle('lame', 'Côté bas lame non parallèle à l’axe X de l’échelle', dir(p.basLame), u);
  if (p.basLame && p.teteBas) regleAngle('lame', 'Côté bas lame non parallèle au bas tête', dir(p.basLame), dir(p.teteBas));
  // Butée : trouvée avec assez de confiance…
  if (p.butee && (!p.butee.trouvee || p.butee.confiance < T.confianceButee))
    erreurs.push({ element: 'butee', regle: p.butee.trouvee ? 'Cran de butée peu sûr' : 'Cran de butée non trouvé (estimé)', ecart: Math.round(p.butee.confiance * 100), tolerance: T.confianceButee * 100, unite: '%' });
  // … et posée sur l'épaulement : au cran, la clé est au moins aussi haute que la lame (sinon la butée est dans la lame).
  if (p.dense?.lines.length && p.basLame && p.hautLame) {
    const y = (q: Point) => (q[0] - f.origin[0]) * n[0] + (q[1] - f.origin[1]) * n[1];
    const hLame = Math.abs(y(p.hautLame[0]) - y(p.basLame[0]));
    const L = p.dense.lines[p.dense.lines.length - 1].x || 1;
    const auCran = p.dense.lines.filter((l) => l.x <= 0.02 * L).map((l) => l.heightPx);
    const h = auCran.length ? Math.max(...auCran) : null;
    if (h !== null && hLame > 0 && h < T.hauteurButee * hLame)
      erreurs.push({ element: 'butee', regle: 'Butée dans la lame (clé moins haute que la lame au cran)', ecart: Math.round((100 * h) / hLame), tolerance: T.hauteurButee * 100, unite: '%' });
  }
  const elements = [...new Set(erreurs.map((e) => e.element))];
  return { ok: !erreurs.length, erreurs, elements };
}
