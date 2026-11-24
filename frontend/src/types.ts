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

export interface AiMarkersResult {
  annotations: Annotation[];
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

export type Mode = 'pan' | 'manual' | 'annotate';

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
