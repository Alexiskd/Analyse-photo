export type Point = [number, number];

export interface ImageInfo {
  id: string;
  width: number;
  height: number;
  version: number;
  /** Arrière-plan : retiré par la gomme locale (removed-ai), en cours (pending) ou en échec (error). */
  background?: 'removed-ai' | 'pending' | 'error';
  /** Message d'erreur du détourage. */
  backgroundError?: string;
  /** Durées du détourage (ms), null tant qu'il n'est pas fini. */
  detourageMs?: Record<string, number> | null;
  /** Méthode de repérage retenue (contours, écart au fond, réunion) et confiance du détourage (0..1). */
  detourage?: { methode: string; confiance: number; candidats: Array<{ methode: string; plausibilite: number }> } | null;
  /** Jeton JWT chiffré (JWE) des facteurs d'échelle X / Y de la photo (équation du second degré). */
  /** Page du catalogue (PDF ou page A4 entière) : échelle connue (mm/px), références en taille réelle ; absent pour une photo. */
  page?: { mmPerPx: number; source: 'pdf' | 'a4' } | null;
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
