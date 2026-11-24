import type { AiMarkersResult, AnalyzeResult, Bitting, Blank, ClaudeCutout, NdArray, Palette, Calibration, IdentifyResult, KeyFrame, Mat3, Point, Pose, DetectCoinResult, ImageInfo } from '../types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    try {
      const body = await res.json();
      if (body?.message) message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    } catch {
      /* corps non JSON */
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const imageUrl = (img: ImageInfo, format: 'jpeg' | 'png' = 'jpeg') =>
  `/api/images/${img.id}?v=${img.version}&format=${format}`;

export function uploadImage(file: Blob, name = 'photo.png'): Promise<ImageInfo> {
  const form = new FormData();
  form.append('file', file, name);
  return request<ImageInfo>('/api/images', { method: 'POST', body: form });
}

/** Mise à l'échelle (recto et verso à la même échelle à l'écran). */
export const resizeImage = (id: string, factor: number) => request<ImageInfo>(`/api/images/${id}/resize`, json({ factor }));

/** Alignement : tête à l'ouest, pointe à l'est, lame horizontale ; image recadrée autour de la clé. */
export const alignImage = (id: string) => request<{ image: ImageInfo; angleDeg: number }>(`/api/images/${id}/align`, json({}));

export const rotateImage = (id: string, clockwise: boolean) =>
  request<ImageInfo>(`/api/images/${id}/rotate`, json({ clockwise }));

export const detectCoin = (id: string) => request<DetectCoinResult>(`/api/images/${id}/detect-coin`, json({}));

export const cutoutUrl = (img: ImageInfo) => `/api/images/${img.id}/cutout?v=${img.version}`;

export const keyFrame = (img: ImageInfo) => request<KeyFrame>(`/api/images/${img.id}/key-frame?v=${img.version}`);

/** Ébauche de la clé : dimensions, contour, repère. Sans mmPerPx, le serveur cherche la pièce de 2 €. */
export const blank = (img: ImageInfo, mmPerPx?: number | null) =>
  request<Blank>(`/api/images/${img.id}/blank?v=${img.version}${mmPerPx ? `&mmPerPx=${mmPerPx}` : ''}`);

/** Code de taille : profondeur et niveau de chaque coupe. Sans pas de profondeur, pas estimé (niveaux relatifs). */
export function bitting(img: ImageInfo, p: { mmPerPx?: number | null; depthStepMm?: number | null; stepSource?: 'catalogue' | 'client' }): Promise<Bitting> {
  const q = new URLSearchParams({ v: String(img.version) });
  if (p.mmPerPx) q.set('mmPerPx', String(p.mmPerPx));
  if (p.depthStepMm) q.set('depthStepMm', String(p.depthStepMm));
  if (p.depthStepMm && p.stepSource) q.set('stepSource', p.stepSource);
  return request<Bitting>(`/api/images/${img.id}/bitting?${q}`);
}

/** Palette couleur clé / ombre / fond et booléen « ombre présente ». */
export const palette = (img: ImageInfo) => request<Palette>(`/api/images/${img.id}/palette?v=${img.version}`);

/** Retrait de l'ombre portée (booléen) : détourage recalculé, nouvelle version de la photo. */
export const setRemoveShadow = (id: string, remove: boolean) =>
  request<{ image: ImageInfo; palette: Palette }>(`/api/images/${id}/shadow`, json({ remove }));

/** Photo réduite en tableau équivalent numpy JSON ({ shape: [h, w, 3], dtype, data }). */
export const ndarray = (img: ImageInfo, pixels = 400) => request<NdArray>(`/api/images/${img.id}/ndarray?pixels=${pixels}`);

/** Détourage par l'API Claude (service Django numpy, ou JavaScript) ; reset = revenir au détourage local. */
export const claudeCutout = (id: string, p: { pixels?: number; reset?: boolean } = {}) =>
  request<ClaudeCutout>(`/api/images/${id}/claude-cutout`, json(p));

export const blankPngUrl = (img: ImageInfo) => `/api/images/${img.id}/blank/png?v=${img.version}`;

/** Identification recto / verso + calibrage automatique par les cotes catalogue de l'ébauche. */
export function identifyKey(recto: File, verso: File, reference?: string): Promise<IdentifyResult> {
  const form = new FormData();
  form.append('recto', recto, recto.name);
  form.append('verso', verso, verso.name);
  if (reference?.trim()) form.append('reference', reference.trim());
  return request<IdentifyResult>('/api/identify', { method: 'POST', body: form });
}

/** Échelle tête → pointe : extrémités accrochées à la clé, axe X collé au bord bas. */
/** Échelle : 1er appui = tête ('tete') ou cran de butée ('butee'), 2e appui = pointe. */
export const scaleEnds = (id: string, head: Point, tip: Point, start: 'tete' | 'butee' = 'butee') =>
  request<KeyFrame & { head: Point; tip: Point; snapped: [boolean, boolean]; engine?: 'texture' | 'detourage' }>(`/api/images/${id}/scale-ends`, json({ head, tip, start }));

export const snapMarker = (id: string, point: Point) =>
  request<{ segment: [Point, Point] }>(`/api/images/${id}/snap`, json({ point }));

/** Repères IA dans le cadre de l'échelle affiché (axes X,Y), s'il existe. */
export const aiMarkers = (id: string, frame?: { origin: Point; u: Point; n: Point } | null, mmPerPx?: number | null, homography?: Mat3 | null) =>
  request<AiMarkersResult>(
    `/api/images/${id}/ai-markers`,
    json({ frame: frame ?? undefined, mmPerPx: mmPerPx ?? undefined, homography: homography ?? undefined }),
  );

/** Position de la caméra par rapport à la clé (perspective), à partir des cotes de lame ou de l'échelle. */
export function pose(img: ImageInfo, p: { bladeLengthMm?: number; bladeWidthMm?: number; mmPerPx?: number }): Promise<Pose> {
  const q = new URLSearchParams({ v: String(img.version) });
  for (const [k, v] of Object.entries(p)) if (v) q.set(k, String(v));
  return request<Pose>(`/api/images/${img.id}/pose?${q}`);
}

export const analyzeImage = (id: string, calib: Calibration, annotationsCount: number, fileName: string) =>
  request<AnalyzeResult>(
    `/api/images/${id}/analyze`,
    json({
      pts: calib.pts,
      diameter: calib.diameter,
      method: calib.method,
      autoDiameter: calib.autoDiameter,
      manualDiameter: calib.manualDiameter,
      coinConfidence: calib.coinConfidence,
      perspectiveNote: calib.perspectiveNote,
      annotationsCount,
      fileName,
    }),
  );
