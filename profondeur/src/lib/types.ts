export type Point = [number, number];

/** Photo en niveaux de gris (+ canal alpha si la photo est déjà détourée, PNG transparent). */
export interface Raster {
  width: number;
  height: number;
  gray: Float32Array;
  alpha: Uint8Array | null;
}

/** Masque de la clé + champ continu servant à l'affinage sous-pixel des bords. */
export interface Mask {
  width: number;
  height: number;
  /** 1 = clé, 0 = fond. */
  data: Uint8Array;
  /** Champ « métal » : élevé sur la clé, bas sur le fond (alpha, ou gris orienté). */
  field: Float32Array;
  /** Niveau du bord dans le champ (seuil d'Otsu, ou 128 pour l'alpha). */
  level: number;
  source: 'alpha' | 'otsu';
}

/**
 * Repère de la clé (pixels de la photo) : X le long du dos de la lame, de la butée vers la pointe ;
 * Y perpendiculaire, du dos vers les entailles (dents vers le nord de l'écran).
 */
export interface Frame {
  origin: Point;
  u: Point;
  n: Point;
  /** Longueur butée → pointe (px). */
  length: number;
}

export interface Cut {
  /** Numéro, de la butée vers la pointe (1 = côté tête). */
  index: number;
  /** Position le long de X depuis la butée (px). */
  xPx: number;
  /** Hauteur restante au fond du creux, depuis le dos (px). */
  bottomPx: number;
  /** Profondeur du creux = hauteur nominale de lame − hauteur au fond (px). */
  depthPx: number;
  /** Fond du creux dans la photo (px). */
  point: Point;
  /** Ajouté à la main (ou par les positions fabricant), pas détecté. */
  source: 'auto' | 'manuel' | 'fabricant';
}
