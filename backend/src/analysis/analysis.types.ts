export type Point = [number, number];

export interface ImageInfo {
  id: string;
  width: number;
  height: number;
  version: number;
  /** Arrière-plan : retiré par la gomme locale (removed-ai), en cours (pending), en échec (error) ou retiré par couleur seulement (color). */
  background?: 'removed-ai' | 'pending' | 'error' | 'color';
  /** Nombre de couleurs retirées du détourage (moteur de suppression de couleur). */
  colorRemovals?: number;
  /** Message d'erreur du détourage. */
  backgroundError?: string;
  /** Jeton JWT chiffré (JWE) des facteurs d'échelle X / Y de la photo (équation du second degré). */
  factorsToken?: string;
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
