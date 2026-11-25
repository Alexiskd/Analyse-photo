export type Point = [number, number];

export interface ImageInfo {
  id: string;
  width: number;
  height: number;
  version: number;
  /** Arrière-plan : retiré dès le chargement par Canva (removed-canva) ou rembg (removed-ai), sinon détourage local. */
  background?: 'removed-canva' | 'removed-ai' | 'local';
  /** Retrait de l'ombre portée demandé (booléen). */
  removeShadow?: boolean;
  /** Ombre portée à bord net : présente, retirée (connu une fois le détourage calculé). */
  shadow?: { present: boolean; removed: boolean };
  /** Découpage par trois filtres (IA, texture, palette) : filtres utilisés, accord (%), objets écartés. */
  filters?: { used: string[]; agreement: Record<string, number>; rejectedObjects: number; seed: string };
  /** Nombre de textures supprimées du détourage par l'utilisateur (filtre « supprimer une texture »). */
  removedTextures?: number;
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
