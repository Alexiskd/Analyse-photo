/**
 * Placement des repères : pose automatique, recalcul qui ne touche jamais à ce que l'utilisateur a placé, et mesures.
 * Le pied de chaque repère de creux est collé sur la barre de référence de son profil (« Côté bas lame » pour le
 * profil haut, « Côté haut lame » pour le profil bas) : seuls x et le fond du creux (y) sont enregistrés.
 * Fonctions pures.
 */
import type { CreuxMesure, Echelle, Placement, Profil, ProfilCle, RepereCreux } from '../types';
import { candidatSuivant, choisirCreux, dents, lisser, minimumsLocaux, type Candidat } from './creux';
import { facteurs, pxVersMm } from './echelle';

/** Repères trouvés par la géométrie, avant toute correction. */
export interface ReperesAuto {
  butee: number;
  pointe: number;
  basLame: number;
  hautLame: number;
}

export function placementInitial(r: ReperesAuto): Placement {
  return {
    butee: { valeur: r.butee, manuel: false },
    pointe: { valeur: r.pointe, manuel: false },
    basLame: { valeur: r.basLame, manuel: false },
    hautLame: { valeur: r.hautLame, manuel: false },
    creux: [],
    creuxFiges: false,
    doubleProfil: false,
  };
}

export const hauteurLame = (p: Placement): number => Math.abs(p.basLame.valeur - p.hautLame.valeur);
export const longueurLame = (p: Placement): number => Math.abs(p.pointe.valeur - p.butee.valeur);

/**
 * Hauteur de matière le long de la lame pour un profil, colonne par colonne, du cran de butée à la pointe.
 * Profil haut : du bord haut à « Côté bas lame ». Profil bas : du bord bas à « Côté haut lame ».
 * Le profil commence un peu avant le cran pour que l'épaulement borde le premier creux.
 */
export function hauteursDuProfil(profil: ProfilCle, p: Placement, cote: Profil): { debut: number; hauteurs: number[] } {
  const marge = Math.round(0.02 * longueurLame(p));
  const debut = Math.max(0, Math.round(p.butee.valeur) - marge);
  const fin = Math.min(profil.haut.length - 1, Math.round(p.pointe.valeur));
  const plafond = 1.6 * hauteurLame(p);
  const hauteurs: number[] = [];
  for (let x = debut; x <= fin; x++) {
    const h = cote === 'haut' ? p.basLame.valeur - profil.haut[x] : profil.bas[x] - p.hautLame.valeur;
    hauteurs.push(Number.isFinite(h) ? Math.min(plafond, Math.max(0, h)) : 0);
  }
  return { debut, hauteurs };
}

/** y du fond d'un creux posé à la colonne x (le bord de la clé à cet endroit). */
export function fondDuCreux(profil: ProfilCle, p: Placement, cote: Profil, x: number): number {
  const i = Math.min(profil.haut.length - 1, Math.max(0, Math.round(x)));
  const bord = cote === 'haut' ? profil.haut[i] : profil.bas[i];
  if (Number.isFinite(bord)) return bord;
  return cote === 'haut' ? p.hautLame.valeur : p.basLame.valeur;
}

const profilsActifs = (p: Placement): Profil[] => (p.doubleProfil ? ['haut', 'bas'] : ['haut']);

function prochainId(creux: readonly RepereCreux[], cote: Profil): string {
  const n = creux.reduce((m, c) => Math.max(m, Number(c.id.slice(1)) || 0), 0);
  return `${cote === 'haut' ? 'h' : 'b'}${n + 1}`;
}

function candidats(profil: ProfilCle, p: Placement, cote: Profil): { debut: number; lisse: number[]; liste: Candidat[] } {
  const { debut, hauteurs } = hauteursDuProfil(profil, p, cote);
  const lisse = lisser(hauteurs);
  return { debut, lisse, liste: minimumsLocaux(lisse) };
}

/** Écart minimal entre deux repères de creux (px) : en dessous, c'est le même creux. */
const ecartMin = (p: Placement): number => Math.max(3, 0.05 * longueurLame(p));

export interface OptionsPlacement {
  /** Facteur du seuil de détection (modèle). */
  seuil: number;
  /** Nombre de creux donné par l'utilisateur (par profil), null : automatique. */
  nombre: number | null;
}

export interface OptionsRecalcul {
  /** Recalcul demandé par l'utilisateur (nouveau nombre de creux) : il passe outre la liste figée. */
  force?: boolean;
  /** Ne recalculer que ce profil ; l'autre est gardé tel quel. */
  seulement?: Profil;
}

/**
 * Recalcule les repères de creux automatiques. Les repères placés par l'utilisateur restent tels quels, et si la
 * liste est figée (un repère ajouté, retiré ou déplacé à la main) rien ne bouge sans demande de l'utilisateur.
 * Avec un nombre imposé, les repères manuels comptent dans le total et l'app complète avec les meilleurs minimums.
 */
export function recalculerCreux(profil: ProfilCle, p: Placement, o: OptionsPlacement, r: OptionsRecalcul = {}): Placement {
  if (p.creuxFiges && !r.force) return p;
  const actifs = profilsActifs(p);
  const refaits = actifs.filter((c) => !r.seulement || c === r.seulement);
  let creux: RepereCreux[] = p.creux.filter((c) => actifs.includes(c.profil) && (c.manuel || !refaits.includes(c.profil)));
  for (const cote of refaits) {
    const { debut, liste } = candidats(profil, p, cote);
    const manuels = creux.filter((c) => c.profil === cote);
    const libres = liste.filter((c) => manuels.every((m) => Math.abs(m.x - (debut + c.index)) >= ecartMin(p)));
    const nombre = o.nombre === null ? null : Math.max(0, o.nombre - manuels.length);
    for (const c of choisirCreux(libres, { hauteurLame: hauteurLame(p), seuil: o.seuil, nombre, ecartMin: ecartMin(p) })) {
      const x = debut + c.index;
      creux = [...creux, { id: prochainId(creux, cote), profil: cote, x, y: fondDuCreux(profil, p, cote, x), manuel: false }];
    }
  }
  return { ...p, creux: trier(creux) };
}

const trier = (creux: RepereCreux[]): RepereCreux[] =>
  [...creux].sort((a, b) => (a.profil === b.profil ? a.x - b.x : a.profil === 'haut' ? -1 : 1));

/** Bouton « + » : ajoute le meilleur minimum pas encore marqué ; à défaut, un repère au milieu du plus grand vide. */
export function ajouterCreux(profil: ProfilCle, p: Placement, cote: Profil): Placement {
  const { debut, liste } = candidats(profil, p, cote);
  const pris = p.creux.filter((c) => c.profil === cote).map((c) => c.x - debut);
  const suivant = candidatSuivant(liste.filter((c) => c.proeminence >= 1), pris, ecartMin(p));
  let x: number;
  if (suivant) x = debut + suivant.index;
  else {
    const bornes = [p.butee.valeur, ...pris.map((i) => i + debut).sort((a, b) => a - b), p.pointe.valeur];
    let k = 0;
    for (let i = 1; i + 1 < bornes.length; i++) if (bornes[i + 1] - bornes[i] > bornes[k + 1] - bornes[k]) k = i;
    x = (bornes[k] + bornes[k + 1]) / 2;
  }
  const nouveau: RepereCreux = { id: prochainId(p.creux, cote), profil: cote, x, y: fondDuCreux(profil, p, cote, x), manuel: true };
  return { ...p, creux: trier([...p.creux, nouveau]), creuxFiges: true };
}

/** Bouton « − » : retire le repère donné, sinon le repère automatique le moins net du profil. */
export function retirerCreux(profil: ProfilCle, p: Placement, cote: Profil, id?: string): Placement {
  const duProfil = p.creux.filter((c) => c.profil === cote);
  if (!duProfil.length) return p;
  let cible = id;
  if (!cible) {
    const { debut, lisse } = candidats(profil, p, cote);
    // Le moins creusé : celui dont le fond est le plus haut dans le profil.
    const hauteur = (c: RepereCreux) => lisse[Math.min(lisse.length - 1, Math.max(0, Math.round(c.x) - debut))] ?? 0;
    const autos = duProfil.filter((c) => !c.manuel);
    cible = (autos.length ? autos : duProfil).reduce((a, b) => (hauteur(b) > hauteur(a) ? b : a)).id;
  }
  return { ...p, creux: p.creux.filter((c) => c.id !== cible), creuxFiges: true };
}

/**
 * Déplace un repère de creux. `x` seul : le repère glisse le long de la lame et son fond suit le bord de la clé.
 * Avec `y` : le fond est posé à la main. Dans les deux cas le pied reste sur la barre de référence.
 */
export function deplacerCreux(profil: ProfilCle, p: Placement, id: string, x: number, y?: number): Placement {
  const min = Math.min(p.butee.valeur, p.pointe.valeur);
  const max = Math.max(p.butee.valeur, p.pointe.valeur);
  const creux = p.creux.map((c) => {
    if (c.id !== id) return c;
    const nx = Math.min(max, Math.max(min, x));
    const haut = Math.min(p.basLame.valeur, p.hautLame.valeur) - hauteurLame(p);
    const bas = Math.max(p.basLame.valeur, p.hautLame.valeur) + hauteurLame(p);
    const ny = y === undefined ? fondDuCreux(profil, p, c.profil, nx) : Math.min(bas, Math.max(haut, y));
    return { ...c, x: nx, y: ny, manuel: true };
  });
  return { ...p, creux: trier(creux), creuxFiges: true };
}

/** Mesures des creux : profondeur du fond du creux à la barre de référence, en px et en mm (au millième). */
export function mesurer(p: Placement, e: Echelle): CreuxMesure[] {
  const f = facteurs(p, e);
  const rangs: Record<Profil, number> = { haut: 0, bas: 0 };
  return trier(p.creux)
    .filter((c) => c.profil === 'haut' || p.doubleProfil)
    .map((c) => {
      const profondeurPx = Math.max(0, c.profil === 'haut' ? p.basLame.valeur - c.y : c.y - p.hautLame.valeur);
      return {
        profil: c.profil,
        rang: ++rangs[c.profil],
        xMm: pxVersMm(Math.abs(c.x - p.butee.valeur), f.x),
        profondeurPx,
        profondeurMm: pxVersMm(profondeurPx, f.y),
      };
    });
}

/** Sommets des dents (x en px) d'un profil, entre les creux marqués. */
export function sommetsDesDents(profil: ProfilCle, p: Placement, cote: Profil): Array<{ x: number; y: number }> {
  const { debut, lisse } = candidats(profil, p, cote);
  const indices = p.creux.filter((c) => c.profil === cote).map((c) => Math.min(lisse.length - 1, Math.max(0, Math.round(c.x) - debut)));
  return dents(lisse, indices).map((i) => ({ x: debut + i, y: fondDuCreux(profil, p, cote, debut + i) }));
}
