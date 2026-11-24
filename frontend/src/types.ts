export type Point = [number, number];
export type Annotation = [Point, Point];

export interface ImageInfo {
  id: string;
  width: number;
  height: number;
  version: number;
  /** Arrière-plan : retiré par IA (rembg) dès le chargement, ou détourage local sans IA. */
  background?: 'removed-ai' | 'local' | 'claude';
  /** Retrait de l'ombre portée demandé (booléen). */
  removeShadow?: boolean;
  shadow?: { present: boolean; removed: boolean };
}

export interface LoadedImage extends ImageInfo {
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

export interface AiMarkersResult {
  annotations: Annotation[];
  /** Nuage de points (cuvettes, alvéoles, perçages) dans le cadre de l'échelle. */
  points?: AiPoint[];
  frame?: { origin: Point; u: Point; n: Point } | null;
  mmPerPx?: number | null;
  note: string;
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
export type Mode = 'pan' | 'manual' | 'annotate' | 'origin' | 'scale';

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
  /** Longueur réelle de la clé (tête → pointe), saisie. */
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
}

export interface View {
  base: number;
  zoom: number;
  offset: Point;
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
    method: 'dom' | 'api' | null;
    sources: Array<{ url: string; title?: string }>;
    message: string;
  } | null;
  faces: { recto: FaceResult; verso: FaceResult };
  message: string;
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
  filtres?: { used: string[]; agreement: Record<string, number>; rejectedObjects: number; seed: string };
}

/** Tableau équivalent numpy en JSON : np.array(data, dtype) redonne le tableau. */
export interface NdArray {
  shape: number[];
  dtype: 'uint8';
  data: unknown;
}

/** Résultat du détourage par l'API Claude (tableau numpy → masque numpy). */
export interface ClaudeCutout {
  image: ImageInfo;
  engine?: 'django' | 'javascript';
  input?: number[];
  mask?: NdArray;
  /** Filtre : masque dilaté d'une cellule, zone de découpe au pixel. */
  filter?: NdArray;
  note?: string;
}
