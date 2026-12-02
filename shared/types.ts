/**
 * Types partagés par le navigateur et le serveur : le contrat de l'API et le vocabulaire du scan.
 * Repère de l'image redressée : tête à gauche, pointe à droite, dents en haut ; x vers la droite, y vers le bas (px).
 */

export type TypeCle = 'ebauche' | 'taillee';
export type Profil = 'haut' | 'bas';

/** D'où vient une cote : tapée par l'utilisateur (figée), lue dans le catalogue, estimée par le modèle, ou absente. */
export type SourceCote = 'saisie' | 'reference' | 'estimee' | 'aucune';

/** Un repère posé sur un axe (px). `manuel` : placé par l'utilisateur, plus jamais recalculé. */
export interface Repere {
  valeur: number;
  manuel: boolean;
}

/** Repère d'un creux : x le long de la lame, y au fond du creux. Son pied reste collé sur la barre de référence. */
export interface RepereCreux {
  id: string;
  profil: Profil;
  x: number;
  y: number;
  manuel: boolean;
}

export interface Placement {
  /** Cran de butée et pointe (x). */
  butee: Repere;
  pointe: Repere;
  /** Côté bas lame et côté haut lame (y). */
  basLame: Repere;
  hautLame: Repere;
  creux: RepereCreux[];
  /** L'utilisateur a ajouté, retiré ou déplacé un repère de creux : la liste n'est plus recalculée toute seule. */
  creuxFiges: boolean;
  doubleProfil: boolean;
}

export interface Echelle {
  /** Cran de butée → pointe (mm). */
  xMm: number | null;
  /** Côté bas lame → côté haut lame (mm). */
  yMm: number | null;
  sourceX: SourceCote;
  sourceY: SourceCote;
}

/** Profondeur d'un creux : du fond du creux à la barre de référence de son profil. */
export interface CreuxMesure {
  profil: Profil;
  /** Rang du creux sur son profil, de la butée vers la pointe (1, 2, 3…). */
  rang: number;
  /** Distance au cran de butée (mm), null sans échelle X. */
  xMm: number | null;
  profondeurPx: number;
  /** Profondeur réelle (mm, au millième), null sans échelle Y. */
  profondeurMm: number | null;
}

/** Bords de la clé redressée, colonne par colonne (y du bord haut et du bord bas ; NaN hors de la clé). */
export interface ProfilCle {
  haut: number[];
  bas: number[];
}

/** Profil tel qu'il voyage en JSON : les colonnes hors de la clé (NaN) deviennent null. */
export interface ProfilTransport {
  haut: Array<number | null>;
  bas: Array<number | null>;
}

/**
 * Modèle unique de l'app : décalages moyens entre le placement automatique et le placement validé.
 * butee / pointe en fraction de la longueur butée → pointe, basLame / hautLame en fraction de la hauteur de lame,
 * seuilCreux en facteur du seuil de détection des creux (1 = réglage d'origine).
 */
export interface Modele {
  butee: number;
  pointe: number;
  basLame: number;
  hautLame: number;
  seuilCreux: number;
  /** Nombre de scans validés pris en compte. */
  validations: number;
}

export const MODELE_NEUTRE: Modele = { butee: 0, pointe: 0, basLame: 0, hautLame: 0, seuilCreux: 1, validations: 0 };

// ───────────────────────────── API ─────────────────────────────

export interface Session {
  nom: string;
  role: 'admin' | 'client';
}

/** Référence d'ébauche du catalogue (les 85 références et les gabarits Silca). */
export interface Ebauche {
  /** Référence normalisée (clé). */
  reference: string;
  libelle: string;
  fabricant: string | null;
  /** Cran de butée → pointe, côté bas → côté haut de lame (mm). */
  xMm: number | null;
  yMm: number | null;
  /** Nombre de creux de la référence (0 ou null : inconnu). */
  creux: number | null;
  /** Un gabarit Silca existe pour cette référence. */
  gabarit: boolean;
}

export interface EbaucheModif {
  libelle?: string;
  fabricant?: string | null;
  xMm?: number | null;
  yMm?: number | null;
  creux?: number | null;
}

/** Scan envoyé au serveur (à la fin de l'analyse, puis à chaque validation). */
export interface ScanEnvoi {
  id: string;
  /** Photo redressée et détourée (data URL JPEG) ; envoyée une seule fois. */
  image?: string;
  largeur: number;
  hauteur: number;
  fabricant: string;
  reference: string;
  echelle: Echelle;
  /** Placement trouvé par l'app, avant toute correction. */
  placementAuto: Placement;
  /** Placement courant (corrigé par l'utilisateur). */
  placement: Placement;
  profil: ProfilTransport;
  valide: boolean;
}

export interface ScanRecu {
  id: string;
  type: TypeCle;
  /** Référence regroupée (variantes de saisie ramenées à la même fiche), null sans référence. */
  groupe: { cle: string; fabricant: string; reference: string } | null;
  modele: Modele;
}

export interface LigneRapport {
  id: string;
  date: string;
  fabricant: string | null;
  reference: string | null;
  /** Clé de regroupement de la référence. */
  groupe: string | null;
  type: TypeCle | null;
  valide: boolean;
  doubleProfil: boolean;
  creux: Array<{ profil: Profil; rang: number; profondeurMm: number | null }>;
  /** Scan de l'ancienne version de l'app (mesures reprises telles quelles). */
  ancien: boolean;
  image: boolean;
}
