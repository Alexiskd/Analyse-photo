/**
 * Repères de la clé redressée, trouvés par la géométrie de sa silhouette : cran de butée, pointe, côté bas lame,
 * côté haut lame, bas de la tête. Fonctions pures.
 */
import type { ProfilCle } from '../types';
import type { ReperesAuto } from '../mesure/placement';
import { centile } from './image';
import { etendue } from './orientation';

export interface ReperesGeometrie extends ReperesAuto {
  /** Bas de la tête (y) : l'échelle X se colle dessus. */
  basTete: number;
  /** Début de la clé côté tête (x). */
  debut: number;
}

/** Part de la hauteur de lame dont un bord doit s'écarter pour marquer le cran de butée. */
const ECART_CRAN = 0.1;

/**
 * Lignes de la lame sur un intervalle de colonnes : « Côté bas lame » est le dos (bord bas le plus extérieur),
 * « Côté haut lame » la dent la plus haute (bord haut le plus extérieur).
 */
function lignes(p: ProfilCle, a: number, b: number): { haut: number; bas: number } {
  return { haut: centile(p.haut.slice(a, b + 1), 0.04), bas: centile(p.bas.slice(a, b + 1), 0.92) };
}

/**
 * Cran de butée : en remontant de la lame vers la tête, la première colonne où un bord s'écarte de la lame
 * (épaulement en haut ou en bas, ou départ de la tête) et y reste.
 */
function chercherButee(p: ProfilCle, depart: number, debut: number, haut: number, bas: number): number {
  const lame = bas - haut;
  const tenue = Math.max(2, Math.round(0.012 * (p.haut.length - debut)));
  const sort = (x: number) => p.haut[x] < haut - ECART_CRAN * lame || p.bas[x] > bas + ECART_CRAN * lame;
  for (let x = depart; x - tenue >= debut; x--) {
    let ok = true;
    for (let k = 0; k <= tenue && ok; k++) ok = sort(x - k);
    if (ok) return x + 1;
  }
  return debut;
}

export function trouverReperes(p: ProfilCle): ReperesGeometrie {
  const { debut, fin } = etendue(p);
  const n = fin - debut;
  let a = Math.round(debut + 0.62 * n);
  const b = Math.round(debut + 0.9 * n);
  let { haut, bas } = lignes(p, a, b);
  let butee = chercherButee(p, a, debut, haut, bas);
  // Deuxième passe : les lignes de la lame sont reprises sur toute la lame trouvée, puis le cran est recalé.
  a = Math.min(a, Math.round(butee + 0.04 * n));
  ({ haut, bas } = lignes(p, a, b));
  butee = chercherButee(p, a + Math.round(0.05 * n), debut, haut, bas);
  let basTete = bas;
  for (let x = debut; x < butee; x++) if (p.bas[x] > basTete) basTete = p.bas[x];
  return { butee, pointe: fin, basLame: bas, hautLame: haut, basTete, debut };
}
