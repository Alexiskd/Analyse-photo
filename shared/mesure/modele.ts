/**
 * Modèle unique de l'app, simple et explicable : la moyenne des écarts entre ce que l'app a placé et ce que
 * l'utilisateur a validé. Il décale les repères automatiques des scans suivants et règle le seuil des creux.
 * Mis à jour à chaque validation (jamais de réentraînement complet). Fonctions pures.
 */
import type { Modele, Placement } from '../types';
import type { ReperesAuto } from './placement';

const borner = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** Décalage maximal appris (fraction de la longueur ou de la hauteur de lame). */
export const DECALAGE_MAX = 0.15;
/** Au-delà de ce nombre de validations, chaque nouvelle validation pèse 1/10 (le modèle suit les habitudes récentes). */
const MEMOIRE = 10;

/** Repères de la géométrie corrigés par le modèle. */
export function appliquerModele(r: ReperesAuto, m: Modele): ReperesAuto {
  const longueur = r.pointe - r.butee;
  const hauteur = r.basLame - r.hautLame;
  return {
    butee: r.butee + m.butee * longueur,
    pointe: r.pointe + m.pointe * longueur,
    basLame: r.basLame + m.basLame * hauteur,
    hautLame: r.hautLame + m.hautLame * hauteur,
  };
}

/**
 * Une validation : chaque décalage avance d'une fraction de l'écart entre le placement automatique et le placement
 * validé. Le seuil des creux monte si l'utilisateur a retiré des creux, baisse s'il en a ajouté.
 */
export function mettreAJourModele(m: Modele, auto: Placement, valide: Placement): Modele {
  const longueur = auto.pointe.valeur - auto.butee.valeur;
  const hauteur = auto.basLame.valeur - auto.hautLame.valeur;
  if (!(Math.abs(longueur) > 1) || !(Math.abs(hauteur) > 1)) return m;
  const taux = 1 / Math.min(m.validations + 1, MEMOIRE);
  const pas = (actuel: number, ecart: number) => borner(actuel + taux * borner(ecart, -DECALAGE_MAX, DECALAGE_MAX), -DECALAGE_MAX, DECALAGE_MAX);
  const compter = (p: Placement) => p.creux.filter((c) => c.profil === 'haut').length;
  const ecartCreux = borner(compter(auto) - compter(valide), -3, 3);
  return {
    butee: pas(m.butee, (valide.butee.valeur - auto.butee.valeur) / longueur),
    pointe: pas(m.pointe, (valide.pointe.valeur - auto.pointe.valeur) / longueur),
    basLame: pas(m.basLame, (valide.basLame.valeur - auto.basLame.valeur) / hauteur),
    hautLame: pas(m.hautLame, (valide.hautLame.valeur - auto.hautLame.valeur) / hauteur),
    seuilCreux: borner(m.seuilCreux * Math.pow(1.08, ecartCreux), 0.5, 2.5),
    validations: m.validations + 1,
  };
}

/** Modèle relu de la base : toute valeur absente ou aberrante revient au réglage neutre. */
export function lireModele(v: unknown): Modele {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const n = (x: unknown, defaut: number, min: number, max: number) => (typeof x === 'number' && Number.isFinite(x) ? borner(x, min, max) : defaut);
  return {
    butee: n(o.butee, 0, -DECALAGE_MAX, DECALAGE_MAX),
    pointe: n(o.pointe, 0, -DECALAGE_MAX, DECALAGE_MAX),
    basLame: n(o.basLame, 0, -DECALAGE_MAX, DECALAGE_MAX),
    hautLame: n(o.hautLame, 0, -DECALAGE_MAX, DECALAGE_MAX),
    seuilCreux: n(o.seuilCreux, 1, 0.5, 2.5),
    validations: Math.round(n(o.validations, 0, 0, 1e9)),
  };
}
