/**
 * Détection des creux : minimums locaux du profil de la lame.
 * Le profil donne, pour chaque colonne entre le cran de butée et la pointe, la hauteur de matière au-dessus de la
 * barre de référence (px). Un creux est un minimum local ; sa proéminence est la remontée du profil de chaque côté.
 * Fonctions pures.
 */

export interface Candidat {
  /** Indice dans le profil (colonne à partir du début du profil). */
  index: number;
  /** Hauteur de matière au fond du creux (px). */
  hauteur: number;
  /** Remontée du profil de part et d'autre du creux (px) : plus elle est grande, plus le creux est net. */
  proeminence: number;
}

/** Lissage léger : médiane sur 3 puis moyenne sur 3 (retire le bruit d'un pixel sans arrondir les creux). */
export function lisser(profil: readonly number[]): number[] {
  const n = profil.length;
  const med = profil.map((v, i) => {
    const a = profil[Math.max(0, i - 1)];
    const c = profil[Math.min(n - 1, i + 1)];
    return Math.max(Math.min(a, v), Math.min(Math.max(a, v), c));
  });
  return med.map((v, i) => (med[Math.max(0, i - 1)] + v + med[Math.min(n - 1, i + 1)]) / 3);
}

/**
 * Tous les minimums locaux du profil avec leur proéminence, de gauche à droite.
 * Un plateau compte pour un seul minimum (placé en son milieu). Un profil qui ne fait que descendre vers un bord
 * (le biseau de la pointe) ne donne pas de minimum : il faut une remontée des deux côtés.
 */
export function minimumsLocaux(profil: readonly number[]): Candidat[] {
  const n = profil.length;
  const out: Candidat[] = [];
  let i = 1;
  while (i < n - 1) {
    if (!(profil[i] < profil[i - 1])) {
      i++;
      continue;
    }
    // Fin du plateau éventuel.
    let j = i;
    while (j + 1 < n && profil[j + 1] === profil[i]) j++;
    if (j + 1 < n && profil[j + 1] > profil[i]) {
      const v = profil[i];
      let gauche = v;
      for (let k = i - 1; k >= 0 && profil[k] >= v; k--) gauche = Math.max(gauche, profil[k]);
      let droite = v;
      for (let k = j + 1; k < n && profil[k] >= v; k++) droite = Math.max(droite, profil[k]);
      out.push({ index: Math.round((i + j) / 2), hauteur: v, proeminence: Math.min(gauche - v, droite - v) });
    }
    i = j + 1;
  }
  return out;
}

export interface OptionsCreux {
  /** Hauteur de la lame (px) : le seuil de proéminence en est une fraction. */
  hauteurLame: number;
  /** Facteur du seuil appris par le modèle (1 = réglage d'origine). */
  seuil?: number;
  /** Nombre de creux donné par l'utilisateur : l'app garde les N meilleurs. */
  nombre?: number | null;
  /** Écart minimal entre deux creux (colonnes) : en dessous, seul le plus net est gardé. */
  ecartMin?: number;
}

/** Fraction de la hauteur de lame qu'un creux doit creuser pour être retenu sans nombre imposé. */
export const PROEMINENCE_MIN = 0.05;

/**
 * Creux retenus, de la butée vers la pointe.
 * - Sans nombre imposé : les minimums dont la proéminence dépasse le seuil.
 * - Avec N imposé : les N meilleurs minimums (proéminence la plus forte), même sous le seuil ; s'il y en a moins
 *   que N, tous ceux trouvés (l'app n'invente pas de creux).
 */
export function choisirCreux(candidats: readonly Candidat[], o: OptionsCreux): Candidat[] {
  const classes: Candidat[] = [];
  for (const c of [...candidats].sort((a, b) => b.proeminence - a.proeminence))
    if (classes.every((d) => Math.abs(d.index - c.index) >= (o.ecartMin ?? 1))) classes.push(c);
  const plancher = Math.max(1, 0.01 * o.hauteurLame);
  const seuil = Math.max(1.5, PROEMINENCE_MIN * o.hauteurLame * (o.seuil ?? 1));
  const gardes =
    o.nombre !== null && o.nombre !== undefined && o.nombre >= 0
      ? classes.filter((c) => c.proeminence >= plancher).slice(0, o.nombre)
      : classes.filter((c) => c.proeminence >= seuil);
  return gardes.sort((a, b) => a.index - b.index);
}

/** Détection complète : lissage, minimums locaux, choix. */
export function detecterCreux(profil: readonly number[], o: OptionsCreux): Candidat[] {
  return choisirCreux(minimumsLocaux(lisser(profil)), o);
}

/** Meilleur candidat pas encore retenu (bouton « ajouter un repère ») ; null s'il n'en reste pas. */
export function candidatSuivant(candidats: readonly Candidat[], pris: readonly number[], ecartMin: number): Candidat | null {
  const libres = candidats.filter((c) => pris.every((p) => Math.abs(p - c.index) >= ecartMin));
  return libres.sort((a, b) => b.proeminence - a.proeminence)[0] ?? null;
}

/** Dents : le sommet du profil entre deux creux voisins (indices dans le profil). */
export function dents(profil: readonly number[], creux: readonly number[]): number[] {
  const tri = [...creux].sort((a, b) => a - b);
  const out: number[] = [];
  for (let k = 0; k + 1 < tri.length; k++) {
    let meilleur = tri[k];
    for (let i = tri[k]; i <= tri[k + 1]; i++) if (profil[i] > profil[meilleur]) meilleur = i;
    out.push(meilleur);
  }
  return out;
}
