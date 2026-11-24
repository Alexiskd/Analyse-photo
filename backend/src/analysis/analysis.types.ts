export type Point = [number, number];

export interface ImageInfo {
  id: string;
  width: number;
  height: number;
  version: number;
  /** Arrière-plan : retiré par IA (rembg) dès le chargement, ou détourage local sans IA. */
  background?: 'removed-ai' | 'local' | 'claude';
  /** Retrait de l'ombre portée demandé (booléen). */
  removeShadow?: boolean;
  /** Ombre portée à bord net : présente, retirée (connu une fois le détourage calculé). */
  shadow?: { present: boolean; removed: boolean };
  /** Découpage par trois filtres (IA, texture, palette) : filtres utilisés, accord (%), objets écartés. */
  filters?: { used: string[]; agreement: Record<string, number>; rejectedObjects: number; seed: string };
}

export interface DetectCoinResult {
  status: 'ok' | 'none';
  /** Support du contour en % (null si aucun candidat). */
  confidence: number | null;
  message: string;
  pts?: Point[];
  diameter?: number;
  center?: Point;
  perspectiveNote?: string;
}

export type AiPointType = 'cuvette' | 'alveole' | 'percage';

/** Point du nuage : position dans la photo et dans le cadre de l'échelle (X le long de la lame, Y depuis le dos). */
export interface AiPoint {
  numero: number;
  type: AiPointType;
  /** Position dans la photo originale (px). */
  image_px: Point;
  x_px: number;
  y_px: number;
  /** En mm si l'échelle est connue, sinon null. */
  x_mm: number | null;
  y_mm: number | null;
}

/** Cadre de l'échelle (repère X,Y) : origine et vecteurs unitaires, en pixels de la photo originale. */
export interface AiFrame {
  origin: Point;
  u: Point;
  n: Point;
}

export interface AiMarkersResult {
  /** Repères des cuvettes : segments [fond de cuvette, pied sur l'axe X] en pixels de la photo. */
  annotations: Array<[Point, Point]>;
  /** Nuage de points (cuvettes, alvéoles, perçages) dans le cadre de l'échelle. */
  points?: AiPoint[];
  frame?: AiFrame | null;
  mmPerPx?: number | null;
  note: string;
}

export interface AnalyzeRequest {
  pts: Point[];
  diameter: number | null;
  method: string;
  autoDiameter: number | null;
  manualDiameter: number | null;
  coinConfidence: number | null;
  perspectiveNote: string;
  annotationsCount: number;
  fileName: string;
}

export interface AnalyzeResult {
  metrics: Record<string, unknown>;
  lines: string[];
  diffPct: number | null;
  calibrationAlert: string;
  summary: string;
  summaryLevel: 'none' | 'ok' | 'alert';
}
