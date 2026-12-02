/**
 * Échelle : conversion px → mm. X va du cran de butée à la pointe, Y du côté bas lame au côté haut lame.
 * Fonctions pures.
 */
import type { Echelle, Placement, SourceCote } from '../types';

/** Arrondi au millième de millimètre. */
export const millieme = (mm: number): number => Math.round(mm * 1000) / 1000;

/** mm par pixel d'une cote réelle posée sur une distance en pixels ; null si l'une des deux manque. */
export function mmParPx(coteMm: number | null, distancePx: number): number | null {
  if (coteMm === null || !(coteMm > 0) || !(Math.abs(distancePx) > 0)) return null;
  return coteMm / Math.abs(distancePx);
}

/** Distance en pixels convertie en mm (au millième) ; null sans échelle. */
export function pxVersMm(px: number, facteur: number | null): number | null {
  return facteur === null || !Number.isFinite(px) ? null : millieme(px * facteur);
}

export interface Facteurs {
  x: number | null;
  y: number | null;
}

/** Facteurs mm/px du placement : X sur butée → pointe, Y sur côté bas → côté haut de lame. */
export function facteurs(p: Placement, e: Echelle): Facteurs {
  return {
    x: mmParPx(e.xMm, p.pointe.valeur - p.butee.valeur),
    y: mmParPx(e.yMm, p.basLame.valeur - p.hautLame.valeur),
  };
}

export const ECHELLE_VIDE: Echelle = { xMm: null, yMm: null, sourceX: 'aucune', sourceY: 'aucune' };

/** Priorité des sources : une cote tapée est figée, puis la référence du catalogue, puis l'estimation. */
const RANG: Record<SourceCote, number> = { aucune: 0, estimee: 1, reference: 2, saisie: 3 };

/**
 * Propose une cote pour un axe. Elle n'est retenue que si la cote en place vient d'une source moins sûre :
 * une valeur saisie n'est jamais remplacée, sauf par une nouvelle saisie.
 */
export function proposerCote(e: Echelle, axe: 'x' | 'y', valeurMm: number | null, source: SourceCote): Echelle {
  const cle = axe === 'x' ? 'xMm' : 'yMm';
  const cleSource = axe === 'x' ? 'sourceX' : 'sourceY';
  const valide = valeurMm !== null && valeurMm > 0;
  if (source === 'saisie') {
    // Champ vidé par l'utilisateur : la cote redevient libre.
    return valide ? { ...e, [cle]: valeurMm, [cleSource]: 'saisie' } : { ...e, [cle]: null, [cleSource]: 'aucune' };
  }
  if (!valide || RANG[source] < RANG[e[cleSource]]) return e;
  return { ...e, [cle]: valeurMm, [cleSource]: source };
}

/** Écart de proportions toléré pour estimer l'échelle d'après le catalogue (5 %). */
export const TOLERANCE_PROPORTIONS = 0.05;

/**
 * Échelle estimée quand ni référence ni cote n'est donnée : la référence du catalogue dont le rapport
 * longueur / hauteur de lame est le plus proche de celui mesuré sur la photo, si l'écart reste sous la tolérance.
 * C'est une estimation : elle est affichée comme telle et cède devant une référence choisie ou une cote saisie.
 */
export function estimerEchelle<T extends { xMm: number | null; yMm: number | null }>(longueurPx: number, hauteurPx: number, catalogue: readonly T[]): T | null {
  if (!(longueurPx > 0) || !(hauteurPx > 0)) return null;
  const rapport = longueurPx / hauteurPx;
  let meilleure: T | null = null;
  let ecartMin = TOLERANCE_PROPORTIONS;
  for (const e of catalogue) {
    if (!e.xMm || !e.yMm) continue;
    const ecart = Math.abs(Math.log(rapport / (e.xMm / e.yMm)));
    if (ecart < ecartMin) {
      ecartMin = ecart;
      meilleure = e;
    }
  }
  return meilleure;
}
