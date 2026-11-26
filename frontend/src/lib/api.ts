import type { AnalyzeResult, Bitting, Blank, Palette, BlankMatch, Calibration, DenseProfile, IdentifyResult, KeyFrame, Point, Pose, DetectCoinResult, ImageInfo } from '../types';
import { decryptJwe, resetSession, session } from './secure';

// ---------- Photos rechargées automatiquement ----------
// Le serveur garde les photos en mémoire : un redéploiement ou une mise en veille (offre gratuite de Render) les efface,
// et toute requête sur la photo répondait « Photo inconnue ou expirée » (404). Le navigateur garde le fichier envoyé :
// sur un 404, il renvoie la photo une fois, note le nouvel identifiant et rejoue la requête.

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** Fichier d'origine de chaque photo envoyée (identifiant d'origine → fichier). */
const sources = new Map<string, { blob: Blob; name: string }>();
/** Identifiant d'origine → identifiant actuel sur le serveur (après rechargement). */
const alias = new Map<string, string>();
const reviving = new Map<string, Promise<string | null>>();

/** Mémorise le fichier d'une photo envoyée, pour pouvoir la renvoyer si le serveur l'a perdue. */
export function rememberSource(id: string, blob: Blob, name: string) {
  sources.set(id, { blob, name });
}

/** Remplace les identifiants de photo d'une URL (ou d'un corps JSON) par leur identifiant actuel. */
const current = (text: string) => text.replace(UUID, (id) => alias.get(id) ?? id);
const originalOf = (id: string) => {
  for (const [orig, cur] of alias) if (cur === id) return orig;
  return id;
};

/** Renvoie la photo au serveur (une seule fois en parallèle) ; nouvel identifiant, ou null si impossible. */
function revive(id: string): Promise<string | null> {
  const orig = originalOf(id);
  const src = sources.get(orig);
  if (!src) return Promise.resolve(null);
  let p = reviving.get(orig);
  if (!p) {
    p = (async () => {
      try {
        const form = new FormData();
        form.append('file', src.blob, src.name);
        const info = await request<ImageInfo>('/api/images', { method: 'POST', body: form }, true);
        alias.set(orig, info.id);
        window.dispatchEvent(new CustomEvent('ap-photo-revived', { detail: { id: orig, newId: info.id } }));
        return info.id;
      } catch {
        return null;
      } finally {
        reviving.delete(orig);
      }
    })();
    reviving.set(orig, p);
  }
  return p;
}

/** fetch d'une ressource de photo (image, masque, PNG) : identifiant à jour, photo renvoyée sur un 404. */
export async function fetchImage(url: string, init?: RequestInit): Promise<Response> {
  const u = current(url);
  const res = await fetch(u, init);
  if (res.status === 404) {
    const id = u.match(UUID)?.[0];
    if (id && (await revive(id))) return fetch(current(url), init);
  }
  return res;
}

/** Requête JSON : réponses chiffrées (JWE) si une session sécurisée est ouverte, déchiffrées ici. */
async function request<T>(url: string, init?: RequestInit, retried = false): Promise<T> {
  const sec = await session();
  const headers = new Headers(init?.headers);
  if (sec) headers.set('x-ap-session', sec.id);
  const u = current(url);
  const body = typeof init?.body === 'string' ? current(init.body) : init?.body;
  const res = await fetch(u, { ...init, body, headers });
  // Photo perdue par le serveur (redémarrage, veille) : renvoyée puis requête rejouée une fois.
  if (res.status === 404 && !retried) {
    const id = u.match(UUID)?.[0] ?? (typeof body === 'string' ? body.match(UUID)?.[0] : undefined);
    if (id && (await revive(id))) return request<T>(url, init, true);
  }
  if (res.ok && sec) {
    if (res.headers.get('x-ap-encrypted') === 'jwe') {
      const body = (await res.json()) as { jwe: string };
      return decryptJwe<T>(body.jwe, sec.key);
    }
    // Session inconnue du serveur (redémarrage) : réponse en clair, nouvelle session au prochain appel.
    if ((res.headers.get('content-type') ?? '').includes('json')) resetSession();
  }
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
  return request<ImageInfo>('/api/images', { method: 'POST', body: form }).then((info) => {
    rememberSource(info.id, file, name);
    return info;
  });
}

/** Mise à l'échelle (recto et verso à la même échelle à l'écran). */
export const resizeImage = (id: string, factor: number) => request<ImageInfo>(`/api/images/${id}/resize`, json({ factor }));

/** Alignement : dents au nord, lame horizontale ; image recadrée autour de la clé. */
export const alignImage = (id: string) => request<{ image: ImageInfo; angleDeg: number }>(`/api/images/${id}/align`, json({}));

export const rotateImage = (id: string, clockwise: boolean) =>
  request<ImageInfo>(`/api/images/${id}/rotate`, json({ clockwise }));

export const detectCoin = (id: string) => request<DetectCoinResult>(`/api/images/${id}/detect-coin`, json({}));

export const cutoutUrl = (img: ImageInfo) => `/api/images/${img.id}/cutout?v=${img.version}`;
/** Masque du détourage (PNG de quelques Ko), posé sur la photo par le navigateur. */
export const maskUrl = (img: ImageInfo) => `/api/images/${img.id}/mask?v=${img.version}`;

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

/** Facteurs X / Y d'une photo : le serveur déchiffre le jeton (les clés ne sont jamais envoyées en clair). */
export const resolveFactors = (token: string) => request<{ x: number; y: number }>('/api/factors/resolve', json({ token }));

export const blankPngUrl = (img: ImageInfo) => `/api/images/${img.id}/blank/png?v=${img.version}`;

/** Identification recto / verso + calibrage automatique par les cotes catalogue de l'ébauche. */
export function identifyKey(recto: File, verso: File, reference?: string): Promise<IdentifyResult> {
  const form = new FormData();
  form.append('recto', recto, recto.name);
  form.append('verso', verso, verso.name);
  if (reference?.trim()) form.append('reference', reference.trim());
  return request<IdentifyResult>('/api/identify', { method: 'POST', body: form }).then((res) => {
    rememberSource(res.faces.recto.image.id, recto, recto.name);
    rememberSource(res.faces.verso.image.id, verso, verso.name);
    return res;
  });
}

/** Axes X,Y : extrémités (cran de butée, pointe) accrochées à la clé, axe X collé au bord bas. */
/** Échelle : 1er appui = tête ('tete') ou cran de butée ('butee'), 2e appui = pointe. */
/** Reconnaissance d'ébauche par la base locale (signature de forme). */
export const matchBlank = (img: ImageInfo) =>
  request<{ matches: BlankMatch[]; recognized: BlankMatch | null; minScore: number }>(`/api/blanks/match/${img.id}?v=${img.version}`);

/** Apprend l'ébauche de la photo (référence connue) dans la base locale. */
export const learnBlank = (img: ImageInfo, reference: string, brand?: string, face: 'recto' | 'verso' = 'recto') =>
  request<{ reference: string; samples: number }>('/api/blanks/learn', json({ imageId: img.id, reference, brand, face }));

/** Avis sur l'ombre retirée d'une photo (apprentissage du perceptron d'ombre, base cleservia). */
export const shadowFeedback = (img: ImageInfo, verdict: 'ok' | 'ombre' | 'rogne') =>
  request<{ backend: string; updates: number; weights: number[] }>(`/api/learning/${img.id}/feedback`, json({ verdict }));

/** Clé taillée ou ébauche (au moins 2 creux ?) : enregistré dans cleservia, le perceptron « taille » apprend. */
export const keyKind = (img: ImageInfo, body: { creux: number; depthMax: number; depthStd: number; nominal: number; removedPercent: number; info?: Record<string, string | number | boolean> }) =>
  request<{ kind: 'taillee' | 'ebauche'; creux: number; confidence: number; updates: number }>(`/api/learning/${img.id}/kind`, json(body));

/** Questionnaire d'un scan : enregistré (table scan_feedback) et appliqué au modèle ; renvoie les réglages modifiés. */
export const sendScanForm = (img: ImageInfo, reponses: object, stats?: { creux: number; depthMax: number; depthStd: number; nominal: number; removedPercent: number }) =>
  request<{ effets: string[]; reglages: { updates: number; creuxSensibilite: number } }>(`/api/learning/${img.id}/form`, json({ reponses, stats }));

/** Mesures d'un scan pour la base des références (px ; mm si l'échelle est connue). */
export interface RefMesures {
  longueurPx: number | null;
  largeurPx: number | null;
  profil: number[] | null;
  cleType: 'taillee' | 'ebauche' | null;
  creuxDetectes: number | null;
  mmPerPx: number | null;
}
/** Fiche d'une référence (table references_cles de cleservia). */
export interface RefFiche {
  reference: string;
  libelle: string;
  marque: string | null;
  longueurMm: number | null;
  largeurMm: number | null;
  creux: number | null;
  echantillons: number;
}
export interface RefMatch extends RefFiche {
  score: number;
  distance: number;
  lue: boolean;
  criteres: Record<string, number | null>;
}

/** Reconnaissance de l'ébauche : références les plus ressemblantes (signature, proportions, profil, cotes, creux). */
export const matchReference = (img: ImageInfo, body: RefMesures & { texte?: string }) =>
  request<{ matches: RefMatch[]; recognized: RefMatch | null; minScore: number }>(`/api/references/${img.id}/match`, json(body));

/** Enregistre la clé sous sa référence (cotes et creux de la référence saisis dans le questionnaire). */
export const addReference = (
  img: ImageInfo,
  body: RefMesures & { reference: string; longueurMm?: number | null; largeurMm?: number | null; creux?: number | null },
) => request<{ reference: string; libelle: string; echantillons: number; effets: string[] }>(`/api/references/${img.id}`, json(body));

/** Placement d'un scan (butée, pointe, axes, repères, creux) → table placements de cleservia. */
export const sendPlacement = (img: ImageInfo, body: object) => request<{ ok: boolean }>(`/api/learning/${img.id}/placement`, json(body));

type SeriesPoint = { t: string; v: number; source?: string };
/** Tableau de bord du modèle cleservia. */
export interface ModelStats {
  modele: unknown;
  questionnaires?: {
    n: number; n_creux: number; creux_exacts: number; ecart_creux: number | null;
    n_ombre: number; ombre_ok: number; n_butee: number; butee_ok: number; n_pointe: number; pointe_ok: number;
    n_reperes: number; reperes_ok: number; n_detourage: number; detourage_ok: number;
  };
  series?: { biaisOmbre: SeriesPoint[]; sensibiliteCreux: SeriesPoint[]; couvertureOmbre: SeriesPoint[]; decalageButee: SeriesPoint[]; biaisTaille: SeriesPoint[] };
  usage?: { tailleMo?: number; maxMo?: number; lignes?: Record<string, number> };
}
export const modelStats = () => request<ModelStats>('/api/learning/stats');

/** Scan enregistré dans cleservia (journal des derniers scans). */
export interface ScanRecord {
  id: string;
  createdAt: string;
  width: number;
  height: number;
  params: Record<string, unknown>;
  rendu: Record<string, unknown>;
  thumbnail?: string;
  feedback?: 'ok' | 'ombre' | 'rogne';
}
/** Profondeur des creux en mm d'un scan (butée → pointe ; null pour un creux mesuré sans échelle). */
export interface ScanDepths {
  id: string;
  createdAt: string;
  fichier: string | null;
  reference: string | null;
  cleType: string | null;
  profondeursMm: Array<number | null>;
}
/** Profondeurs en mm de tous les scans enregistrés dans cleservia (plus récents d'abord). */
export const scanDepths = (limit = 500) => request<ScanDepths[]>(`/api/learning/profondeurs?limit=${limit}`);

/** Derniers scans enregistrés (plus récents d'abord). */
export const recentScans = (limit = 20) => request<ScanRecord[]>(`/api/learning/photos?limit=${limit}`);

/** Axe X collé à la clé : décalage le long de n (px) qui rend l'axe (origin, u) tangent au bas de la tête. */
export const axisTangent = (id: string, origin: Point, u: Point, n: Point) =>
  request<{ offset: number }>(`/api/images/${id}/axis-tangent`, json({ origin, u, n }));

/** Profil dense : un repère par pas du cran de butée (origine) à la pointe (lengthPx), creux et statistiques. */
export const denseProfile = (
  id: string,
  body: { origin: Point; u: Point; n: Point; lengthPx: number; stepPx?: number; mmPerPx?: number | null; mmPerPxY?: number | null },
) => request<DenseProfile>(`/api/images/${id}/dense-profile`, json(body));

/** Cran de butée et pointe placés automatiquement, avec les axes X,Y (comme deux appuis manuels). */
export const autoKeyEnds = (img: ImageInfo) =>
  request<{
    ends: KeyFrame & { head: Point; tip: Point; snapped: [boolean, boolean]; engine?: 'texture' | 'detourage' };
    butee: Point;
    tip: Point;
    shoulderFound: boolean;
    confidence: number;
  }>(`/api/images/${img.id}/key-ends?v=${img.version}`);

export const scaleEnds = (id: string, head: Point, tip: Point, start: 'tete' | 'butee' = 'butee') =>
  request<KeyFrame & { head: Point; tip: Point; snapped: [boolean, boolean]; engine?: 'texture' | 'detourage' }>(`/api/images/${id}/scale-ends`, json({ head, tip, start }));

export const snapMarker = (id: string, point: Point) =>
  request<{ segment: [Point, Point] }>(`/api/images/${id}/snap`, json({ point }));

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

/** Catalogues d'ébauches : pages à ouvrir pour une référence (Silca en tête par défaut). */
export const catalogPlan = (reference: string, brand?: string) =>
  request<Array<{ id: string; name: string; url: string }>>('/api/catalogs/plan', json({ reference, brand }));

/** Jeton de contribution (12 h) transmis à l'extension navigateur. */
export const catalogToken = () => request<{ token: string; expiresIn: number }>('/api/catalogs/token', json({}));

/** Cotes publiques d'une ébauche (contributions de l'extension comprises). */
export const catalogLookup = (reference: string) =>
  request<NonNullable<IdentifyResult['catalog']>>(`/api/catalog/${encodeURIComponent(reference)}`);
