export type Point = [number, number];
export type Annotation = [Point, Point];

export interface ImageInfo {
  id: string;
  width: number;
  height: number;
  version: number;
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

export type Mode = 'pan' | 'manual' | 'annotate' | 'origin';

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

/** Axes gradués affichés : repère + échelle saisie par l'utilisateur. */
export interface Axes {
  frame: KeyFrame;
  /** Longueur réelle de la clé (tête → pointe), saisie. */
  keyLengthMm: number;
  /** Pas des graduations, saisi. */
  stepMm: number;
  mmPerPx: number;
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
    coinMmPerPx: number | null;
    ecartPct: number | null;
    message: string;
  } | null;
  blank: Blank | null;
}

export interface IdentifyResult {
  /** true si les cotes de l'ébauche ont été trouvées (API ou DOM). */
  found: boolean;
  identification: KeyIdentification;
  catalog: {
    reference: string;
    dimensions: { keyLengthMm?: number; bladeLengthMm?: number; bladeWidthMm?: number };
    method: 'dom' | 'api' | null;
    sources: Array<{ url: string; title?: string }>;
    message: string;
  } | null;
  faces: { recto: FaceResult; verso: FaceResult };
  message: string;
}
