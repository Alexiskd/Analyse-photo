export type Point = [number, number];
export type Annotation = [Point, Point];

export interface ImageInfo {
  id: string;
  width: number;
  height: number;
  version: number;
  /** Arrière-plan : retiré par la gomme locale (removed-ai), en cours (pending) ou en échec (error). */
  background?: 'removed-ai' | 'pending' | 'error';
  /** Message d'erreur du détourage. */
  backgroundError?: string;
  /** Durées du détourage côté serveur (ms) : gomme, bord, ombre, masque, préparation, total. */
  detourageMs?: Record<string, number> | null;
  /** Jeton JWT chiffré (JWE) des clés de la photo : équation du second degré dont les racines sont les facteurs X / Y. */
  factorsToken?: string;
  /** Page du catalogue (PDF ou page A4 entière) : échelle connue, références en taille réelle ; absent pour une photo. */
  page?: { mmPerPx: number; source: 'pdf' | 'a4' } | null;
}

export interface LoadedImage extends ImageInfo {
  /** Placement d'affichage (rotation, échelle, centre) ; absent = photo telle quelle, centrée. */
  place?: Placement;
  fileName: string;
}

export interface Calibration {
  pts: Point[];
  diameter: number | null;
  method: string;
  autoDiameter: number | null;
  manualDiameter: number | null;
  autoCenter: Point | null;
  coinConfidence: number | null;
  perspectiveNote: string;
}

export interface DetectCoinResult {
  status: 'ok' | 'none';
  confidence: number | null;
  message: string;
  pts?: Point[];
  diameter?: number;
  center?: Point;
  perspectiveNote?: string;
}

export interface AiPoint {
  numero: number;
  type: 'cuvette' | 'alveole' | 'percage';
  image_px: Point;
  x_px: number;
  y_px: number;
  x_mm: number | null;
  y_mm: number | null;
}

export interface AnalyzeResult {
  metrics: Record<string, unknown>;
  lines: string[];
  diffPct: number | null;
  calibrationAlert: string;
  summary: string;
  summaryLevel: 'none' | 'ok' | 'alert';
}

/** 'scale' : échelle posée comme un repère (appui sur la tête, puis sur la pointe de la clé). */
export type Mode = 'pan' | 'manual' | 'annotate' | 'remove' | 'origin' | 'scale';

/** Repère X,Y de la clé (croix latine), en pixels de la photo originale. */
export interface KeyFrame {
  origin: Point;
  u: Point;
  n: Point;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  lengthPx: number;
  /** Bas de la tête de la clé : décalage le long de Y depuis l'origine (px), hors ombre portée (GET key-frame). */
  headBottom?: number | null;
}

export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** Position de la caméra par rapport à la clé (GET /api/images/:id/pose). */
export interface Pose {
  /** mm du plan de la clé (X vers la pointe, Y vers les entailles) → px de la photo. */
  homography: Mat3;
  intrinsics: { f: number; cx: number; cy: number; width: number; height: number; focal35: number };
  rotation: Mat3;
  translation: [number, number, number];
  cameraPosition: [number, number, number];
  tiltDeg: number;
  distanceMm: number;
  corners: { image: [Point, Point, Point, Point]; model: [Point, Point, Point, Point] };
  reprojErrorPx: number;
  mirrored: boolean;
}

/** Axes gradués affichés : repère + échelle saisie par l'utilisateur. */
export interface Axes {
  frame: KeyFrame;
  /** Longueur réelle cran de butée → pointe, saisie. */
  keyLengthMm: number;
  /** Pas des graduations, saisi. */
  stepMm: number;
  mmPerPx: number;
  /** Perspective (position de la caméra) : graduations projetées par three.js. */
  pose?: Pose | null;
  /**
   * Unité des graduations : 'px' = repère dans le plan de l'image (toujours en pixels, sans échelle),
   * 'mm' = échelle connue (catalogue ou dimension saisie). Défaut 'mm'.
   */
  unit?: 'px' | 'mm';
  /** Échelle recalculée à partir des longueurs réelles saisies : nombre de repères utilisés. */
  fromMarkers?: number;
  /** Échelle de l'axe Y (mm/px) : hauteur réelle de la butée saisie ÷ hauteur du repère Butée ; sinon mmPerPx. */
  mmPerPxY?: number;
  /** Hauteur du repère Butée (px), modifiable ; défaut : hauteur de la clé au cran de butée. */
  buteeHeightPx?: number;
  /**
   * Axe X de l'échelle affiché sur le bas de la tête : décalage (px, le long de Y) entre le repère de mesure (posé sur
   * le dos de la lame, d'où partent le profil dense et les profondeurs) et l'axe X dessiné. Négatif sous la lame.
   */
  decalageX?: number;
  /** Échelle posée automatiquement d'après l'échelle estimée (aucune distance saisie) : incertitude et origine. */
  estimee?: { incertitudePct: number; source: 'apprise' | 'typique'; echantillons: number };
}

export interface View {
  base: number;
  zoom: number;
  offset: Point;
  /** Rotation d'affichage (radians, sens horaire à l'écran). La photo n'est jamais tournée elle-même. */
  angle?: number;
  /** Miroir horizontal d'affichage (appliqué avant la rotation) : clé toujours tête à gauche, dents en haut. */
  flip?: boolean;
}

/**
 * Placement d'affichage d'une photo dans l'espace commun de la visionneuse (recto et verso partagent la même vue) :
 * rotation (dents au nord), facteur d'échelle (même taille de clé à l'écran sur les deux faces) et centre de la clé.
 * Les pixels de la photo ne changent jamais : seul l'affichage (et l'échelle par-dessus) s'adapte.
 */
export interface Placement {
  angle: number;
  scale: number;
  center: Point;
  /** Photo affichée en miroir (la photo elle-même n'est pas modifiée). */
  flip?: boolean;
}

export const EMPTY_CALIBRATION: Calibration = {
  pts: [],
  diameter: null,
  method: 'Non calibré',
  autoDiameter: null,
  manualDiameter: null,
  autoCenter: null,
  coinConfidence: null,
  perspectiveNote: 'Non évaluée',
};

/** Ébauche de la clé plate renvoyée par l'API (GET /api/images/:id/blank). */
export interface Blank {
  scale: { mmPerPx: number | null; source: 'piece' | 'client' | null; coinDiameterPx: number | null };
  frame: KeyFrame;
  dimensions: {
    lengthPx: number;
    bladeLengthPx: number;
    bladeWidthPx: number;
    headWidthPx: number;
    lengthMm: number | null;
    bladeLengthMm: number | null;
    bladeWidthMm: number | null;
    headWidthMm: number | null;
  };
  bbox: [number, number, number, number];
  outline: { px: Point[]; mm: Point[] | null };
}

export interface KeyText {
  text: string;
  face: 'recto' | 'verso';
  kind: 'fabricant' | 'reference' | 'autre';
}

export interface KeyIdentification {
  texts: KeyText[];
  fabricants: string[];
  references: string[];
  name: string | null;
  brand: string | null;
  stampedText: string[];
  candidates: Array<{ brand: string; reference: string; note?: string }>;
  cutSides: 'un' | 'deux' | null;
  confidence: number;
  note: string;
}

export interface FaceResult {
  image: ImageInfo;
  scale: {
    mmPerPx: number | null;
    source: 'catalogue' | null;
    basis: 'lame' | 'longueur' | 'largeur' | null;
    message: string;
  } | null;
  blank: Blank | null;
  pose: Pose | null;
}

export interface IdentifyResult {
  /** true si les cotes de l'ébauche ont été trouvées (API ou DOM). */
  found: boolean;
  identification: KeyIdentification;
  catalog: {
    reference: string;
    dimensions: { keyLengthMm?: number; bladeLengthMm?: number; bladeWidthMm?: number; depthStepMm?: number };
    method: 'dom' | 'api' | 'json' | 'extension' | 'proxy' | 'ocr' | null;
    sources: Array<{ url: string; title?: string }>;
    message: string;
  } | null;
  /** Base locale d'ébauches (signature de forme) : ressemblances, ébauche reconnue, signatures apprises. */
  recognition?: { matches: BlankMatch[]; recognized: BlankMatch | null; learned: { reference: string; samples: number } | null };
  faces: { recto: FaceResult; verso: FaceResult };
  message: string;
}

/** Ébauche de la base locale ressemblant à la clé (ressemblance 0 → 100 %). */
export interface BlankMatch {
  reference: string;
  brand: string | null;
  distance: number;
  score: number;
  samples: number;
}

/** Une coupe du code de taille (de l'épaulement vers la pointe). */
export interface BittingCut {
  index: number;
  xPx: number;
  depthPx: number;
  point: Point;
  xUm: number | null;
  depthUm: number | null;
  level: number;
  deviation: number;
  doubtful: boolean;
}

/** Code de taille lu sur la lame (GET /api/images/:id/bitting). */
export interface Bitting {
  code: string;
  cuts: BittingCut[];
  unit: 'um' | 'px';
  bladeHeightPx: number;
  bladeHeightUm: number | null;
  stepPx: number;
  stepUm: number | null;
  stepSource: 'catalogue' | 'client' | 'estime';
  levels: 'absolus' | 'relatifs';
  confidence: number;
  message: string;
  /** Courbe de hauteur de la lame (épaulement → pointe), en pixels de la photo originale. */
  profile?: Point[];
}

/** Teinte de la palette (GET /api/images/:id/palette). */
export interface Swatch {
  hex: string;
  rgb: [number, number, number];
  part: number;
  ratio: number;
  chroma: [number, number, number];
}

/** Palette couleur clé / ombre / fond et booléens d'ombre. */
export interface Palette {
  cle: Swatch[];
  ombre: Swatch[];
  fond: Swatch[];
  fondMoyen: string;
  ombrePresente: boolean;
  ombreSupprimee: boolean;
  ombrePart: number;
  message: string;
}

/** Profil dense (POST /api/images/:id/dense-profile) : repères du cran de butée à la pointe, creux, statistiques. */
export interface DenseLine {
  x: number;
  base: Point;
  top: Point;
  heightPx: number;
}
export interface Creux {
  index: number;
  /** Bord du creux : « haut » (bord à dent / côté dent) ou « bas » (second bord à dent d'une clé à double profil). */
  profil?: 'haut' | 'bas';
  xStartPx: number;
  xBottomPx: number;
  xEndPx: number;
  bottom: Point;
  depthPx: number;
  widthPx: number;
  areaPx2: number;
  xMm: number | null;
  depthMm: number | null;
  widthMm: number | null;
  /** Lot 10 : score de validation du creux (0 → 1). */
  score?: number;
  /** Lot 11 : pied du repère sur la droite du dos, hauteur du fond au-dessus du dos (px / mm). */
  pied?: Point;
  hauteurDosPx?: number;
  hauteurDosMm?: number | null;
  /** Profondeur réelle estimée (mm) : hauteur au-dessus du dos × correction des 13 perceptrons « profondeur/* ». */
  profondeurReelleMm?: number | null;
  correctionPct?: number;
}
export interface DenseStats {
  count: number;
  unit: 'mm' | 'px';
  nominal: number;
  meanHeight: number;
  depthMean: number;
  depthMedian: number;
  depthMin: number;
  depthMax: number;
  depthStd: number;
  widthMean: number;
  spacingMean: number;
  removedArea: number;
  removedPercent: number;
}
export interface DenseProfile {
  stepPx: number;
  lines: DenseLine[];
  creux: Creux[];
  stats: DenseStats;
  message: string;
  /** Clé à double profil : les deux bords parallèles sont des bords à dent (profondeur → dent la plus haute du bord opposé). */
  doubleProfil?: boolean;
  /** Noms des deux bords parallèles : « Côté haut lame » / « Côté bas lame ». */
  bords?: [string, string];
  /** Nombre de profils (bords à dent) : 1 = haut seulement, 2 = haut et bas ; les repères en dépendent. */
  nbProfils?: 1 | 2;
  profils?: Array<'haut' | 'bas'>;
  /** Outil « double profil » : probabilité d'un second bord à dent et source de la décision. */
  doubleProba?: number;
  doubleSource?: 'regle' | 'perceptron';
  /** Lot 12 : type de clé rendu avec le profil (signature des creux validés et des marches, perceptron « type »). */
  type?: { kind: 'taillee' | 'ebauche'; creux: number; proba: number; source: 'regle' | 'perceptron' };
  /**
   * Lignes des deux bords calculées par le serveur (px le long de Y depuis l'axe X) : « dent la plus haute » et « côté
   * plat » (ou « bord à dent 2 »), protégées d'un point isolé (halo, reste d'ombre).
   */
  niveaux?: { haut: number; bas: number; source: { haut: 'maximum' | 'robuste' | 'gabarit'; bas: 'minimum' | 'robuste' }; confiance: number; sousOutils: number[] };
  /** Outil « dents » : sommet et hauteur de chaque dent, bord du haut puis bord du bas (double profil). */
  dents?: Dent[];
}

/** Une dent d'un bord de la lame : sommet, aplomb sur la ligne du bord opposé, hauteur entre les deux. */
export interface Dent {
  index: number;
  bord: 'haut' | 'bas';
  xPx: number;
  sommet: Point;
  pied: Point;
  hauteurPx: number;
  xMm: number | null;
  hauteurMm: number | null;
}

/**
 * Outil placé automatiquement puis replacé à la main dans la visionneuse (glisser le corps pour déplacer,
 * glisser une extrémité pour étendre) : nouvelle géométrie validée au relâcher.
 */
export type ToolEdit =
  | { kind: 'axes'; axes: Axes; what: 'deplacer' | 'pointe' | 'hauteur' | 'butee' | 'hauteur-butee' }
  | { kind: 'annotation'; index: number; seg: Annotation }
  | { kind: 'guide'; index: number; seg: Annotation };

/** Affichage de chaque outil et sous-outil dans la visionneuse (Paramètres) : affichage seulement, rien n'est recalculé. */
export interface Affichage {
  axeX: boolean;
  axeY: boolean;
  graduations: boolean;
  pointe: boolean;
  butee: boolean;
  barresLame: boolean;
  libellesBarres: boolean;
  reperesCreux: boolean;
  pointsCreux: boolean;
  profondeurs: boolean;
  nuage: boolean;
  profilTaille: boolean;
}

/** Outils déjà affichés : affichés par défaut ; le nuage de repères (profil dense) est masqué par défaut. */
export const AFFICHAGE_DEFAUT: Affichage = {
  axeX: true,
  axeY: true,
  graduations: true,
  pointe: true,
  butee: true,
  barresLame: true,
  libellesBarres: true,
  reperesCreux: true,
  pointsCreux: true,
  profondeurs: true,
  nuage: false,
  profilTaille: true,
};
