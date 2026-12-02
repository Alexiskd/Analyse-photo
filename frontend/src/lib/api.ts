import type { AnalyzeResult, Bitting, Blank, Palette, BlankMatch, Calibration, DenseProfile, IdentifyResult, KeyFrame, Point, Pose, ImageInfo } from '../types';
import { decryptJwe, resetSession, session } from './secure';
import { ApiError } from './erreurs';

// ---------- Scans ----------
// Les scans sont enregistrés dans la base cleservia dès l'envoi : le navigateur n'en garde aucune copie (ni fichier
// en mémoire, ni cache HTTP). Après un redémarrage du serveur, c'est le serveur qui relit le scan depuis la base.

/** fetch d'une ressource de scan (image, masque, PNG), sans cache navigateur. */
export function fetchImage(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { ...init, cache: 'no-store' });
}

/** Prévenu quand un appel attend avant un nouvel essai (serveur qui redémarre ou occupé) ; null : attente finie. */
let onAttente: ((message: string | null) => void) | null = null;
export const surAttente = (fn: ((message: string | null) => void) | null) => {
  onAttente = fn;
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Appels rejouables sans effet de bord : lectures, et calculs sur une photo déjà envoyée. */
const rejouable = (url: string, init?: RequestInit) =>
  !(init?.body instanceof FormData) && (!init?.method || init.method === 'GET' || /^\/api\/(images|measure)\//.test(url));
const DELAIS = [1500, 4000];

/**
 * Appel au serveur avec nouveaux essais : un 502 / 503 / 504 (serveur qui redémarre ou occupé) ou une coupure réseau
 * est réessayé deux fois (1,5 s puis 4 s) pour les appels rejouables, avant de rendre une ApiError lisible.
 */
async function appel(url: string, init: RequestInit): Promise<Response> {
  const essais = rejouable(url, init) ? DELAIS.length + 1 : 1;
  for (let i = 0; ; i++) {
    let res: Response | null = null;
    let err: unknown = null;
    try {
      res = await fetch(url, init);
    } catch (e) {
      err = e;
    }
    const again = i < essais - 1 && (!res || res.status === 502 || res.status === 503 || res.status === 504);
    if (!again) {
      if (i > 0) onAttente?.(null);
      // Session expirée ou fermée : retour à la page de connexion.
      if (res?.status === 401 && !url.startsWith('/api/auth')) window.location.reload();
      if (res) return res;
      throw new ApiError(err instanceof Error ? err.message : 'Failed to fetch', 0, url);
    }
    onAttente?.(`Serveur occupé ou en redémarrage — nouvel essai ${i + 2}/${essais}…`);
    await pause(DELAIS[i]);
  }
}

/** Requête JSON : réponses chiffrées (JWE) si une session sécurisée est ouverte, déchiffrées ici. */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const sec = await session();
  const headers = new Headers(init?.headers);
  if (sec) headers.set('x-ap-session', sec.id);
  const res = await appel(url, { ...init, headers, cache: 'no-store' });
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
    throw new ApiError(message, res.status, url);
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

export function uploadImage(file: Blob, name = 'photo.png', pageMm?: { largeurMm: number; hauteurMm: number } | null): Promise<ImageInfo> {
  const form = new FormData();
  form.append('file', file, name);
  // Page du catalogue (PDF) : dimensions en mm, le serveur en tire l'échelle (références en taille réelle).
  if (pageMm) {
    form.append('pageLargeurMm', String(pageMm.largeurMm));
    form.append('pageHauteurMm', String(pageMm.hauteurMm));
  }
  return request<ImageInfo>('/api/images', { method: 'POST', body: form });
}

/** Gabarit d'ébauche enregistré depuis une page du catalogue (cotes en mm, taille réelle). */
export interface Gabarit {
  reference: string;
  longueurMm: number;
  largeurMm: number;
  teteMm: number;
  cranMm: number;
}

/** Enregistre le gabarit de l'ébauche de la page du catalogue pour une référence. */
export const enregistrerGabarit = (id: string, reference: string) => request<Gabarit>(`/api/images/${id}/gabarit`, json({ reference }));

/** Gabarits déjà enregistrés. */
export const listeGabarits = () => request<Gabarit[]>('/api/gabarits');

/** Mise à l'échelle (recto et verso à la même échelle à l'écran). */
export const resizeImage = (id: string, factor: number) => request<ImageInfo>(`/api/images/${id}/resize`, json({ factor }));

/** Upload : photo recadrée sur la clé puis zone agrandie en interne (sans API) ; repérage refait sur la zone. */
export const cadrerAgrandir = (id: string) =>
  request<{ image: ImageInfo; cadre: { x: number; y: number; w: number; h: number }; facteur: number; moteur: 'fsrcnn+espcn' | 'interne' | 'aucun' }>(`/api/images/${id}/cadrer-agrandir`, json({}));

/** Alignement : dents au nord, lame horizontale ; image recadrée autour de la clé. */
export const alignImage = (id: string) => request<{ image: ImageInfo; angleDeg: number }>(`/api/images/${id}/align`, json({}));

/** Clé retournée (dents de l'autre côté) : repère de la clé inversé côté serveur, nouvelle version de la photo. */
export const retournerCle = (id: string) => request<ImageInfo & { inverserDents: boolean }>(`/api/images/${id}/retourner`, { method: 'POST' });
export const rotateImage = (id: string, clockwise: boolean) =>
  request<ImageInfo>(`/api/images/${id}/rotate`, json({ clockwise }));


/** Bords haut et bas de la tête (droites t = a + b·s dans le repère origine, u, n de l'échelle). */
/** Dos de la lame : droite t = a + b·s dans le repère donné (origine au cran, u, n vers les dents). */
export const bladeBack = (id: string, origin: Point, u: Point, n: Point) =>
  request<{ a: number; b: number; colonnes: number }>(`/api/images/${id}/blade-back`, json({ origin, u, n }));

/** Dos de la lame ajusté par itérations côté serveur, en un seul aller-retour : repère final. */
export const bladeBackAligne = (id: string, origin: Point, u: Point, n: Point) =>
  request<{ origin: Point; u: Point; n: Point; colonnes: number; passes: number }>(`/api/images/${id}/blade-back-aligne`, json({ origin, u, n }));


export const keyFrame = (img: ImageInfo) => request<KeyFrame>(`/api/images/${img.id}/key-frame?v=${img.version}`);

/** Étape 3 en un seul appel : repère de la clé + cran de butée / pointe automatiques (null si introuvables). */
export const placementInit = (img: ImageInfo) =>
  request<{
    frame: KeyFrame;
    ends: Awaited<ReturnType<typeof autoKeyEnds>> | null;
    /** Orientation d'affichage (dos de la lame horizontal, pointe à droite, dents en haut), perceptrons appliqués. */
    affichage: {
      angle: number;
      flip: boolean;
      miroir: boolean;
      retournee: boolean;
      correctionRad: number;
      alignement: { correctionDeg: number; residuPx: number; points: number } | null;
    } | null;
    /** Outil 6 : axe X prêt à l'emploi (dos de la lame, bas de la tête, cran de butée → pointe), px de la photo. */
    axe: (KeyFrame & { teteOffsetPx: number; dosOffsetPx: number; apprisPx: number }) | null;
    /** Lot 8 : échelle en mm de la référence reconnue (deux cotes, écart X / Y), null si aucune référence reconnue. */
    echelle: {
      reference: string;
      score: number;
      mmPerPx: number;
      mmPerPxY: number;
      longueurPx: number;
      largeurPx: number;
      ecartPct: number | null;
      coherente: boolean;
      facteur: number;
    } | null;
    detourageMs: Record<string, number> | null;
    /** Méthode de repérage retenue et confiance du détourage (0..1). */
    detourage: { methode: string; confiance: number; candidats: Array<{ methode: string; plausibilite: number }> } | null;
  }>(`/api/images/${img.id}/placement?v=${img.version}`);

/** Ébauche de la clé : dimensions, contour, repère. Sans mmPerPx, échelle de la page du catalogue si c'en est une. */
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
  return request<IdentifyResult>('/api/identify', { method: 'POST', body: form });
}

/** Axes X,Y : extrémités (cran de butée, pointe) accrochées à la clé, axe X collé au bord bas. */
/** Échelle : 1er appui = tête ('tete') ou cran de butée ('butee'), 2e appui = pointe. */
/** Reconnaissance d'ébauche par la base locale (signature de forme). */
export const matchBlank = (img: ImageInfo) =>
  request<{ matches: BlankMatch[]; recognized: BlankMatch | null; minScore: number }>(`/api/blanks/match/${img.id}?v=${img.version}`);

/** Apprend l'ébauche de la photo (référence connue) dans la base locale. */
export const learnBlank = (img: ImageInfo, reference: string, brand?: string, face: 'recto' | 'verso' = 'recto') =>
  request<{ reference: string; samples: number }>('/api/blanks/learn', json({ imageId: img.id, reference, brand, face }));

/** Avis sur l'ombre retirée d'une photo : ajuste les seuils du retrait d'ombre (base cleservia). */
export const shadowFeedback = (img: ImageInfo, verdict: 'ok' | 'ombre' | 'rogne') =>
  request<{ backend: string; reglages: { updates: number } }>(`/api/learning/${img.id}/feedback`, json({ verdict }));

/** Clé taillée ou ébauche (au moins 2 creux ?) : type enregistré dans cleservia avec la photo. */
export const keyKind = (img: ImageInfo, body: { creux: number; depthMax: number; depthStd: number; nominal: number; removedPercent: number; info?: Record<string, string | number | boolean> }) =>
  request<{ kind: 'taillee' | 'ebauche'; creux: number }>(`/api/learning/${img.id}/kind`, json(body));

/** Élément placé à la main sur un scan (table placements_manuels). */
export interface PlacementManuel {
  element: string;
  idx?: number;
  donnees: unknown;
}
/** Enregistre l'état des placements faits à la main (remplace les éléments de même nom pour ce scan). */
export const placementsManuels = (imageId: string, elements: PlacementManuel[]) =>
  request<{ ok: boolean; elements: number }>(`/api/learning/${imageId}/placements-manuels`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ elements }) });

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
    n_reperes: number; reperes_ok: number; n_reperage?: number; reperage_ok?: number;
  };
  series?: { sensibiliteCreux: SeriesPoint[]; couvertureOmbre: SeriesPoint[]; decalageButee: SeriesPoint[] };
  usage?: { tailleMo?: number; maxMo?: number; lignes?: Record<string, number> };
  /** Banque de perceptrons des outils (un ou deux neurones par outil). */
  perceptrons?: PerceptronInfo[];
}
export interface PerceptronInfo {
  outil: string;
  nom: string;
  role: 'classe' | 'regression';
  description: string;
  entrees: string[];
  poids: number[];
  biais: number;
  updates: number;
  sortie: number | null;
  /** Taille du modèle : simple (un poids par entrée) ou étendu (carrés et produits des entrées en plus). */
  taille?: 'simple' | 'etendu';
}
export const modelStats = () => request<ModelStats>('/api/learning/stats');

/** Lot 13 : seuils du contrôle qualité du navigateur (appris par cleservia). */
export const seuilsPhoto = () => request<{ nettete: number; sombre: number; reflets: number; bouge: number; updates: number }>('/api/learning/seuils-photo');
/** Lot 13 : mesure de qualité faite sur l'aperçu, enregistrée avec la photo dans cleservia. */
export const sendQualite = (img: ImageInfo, q: object) => request<{ ok: boolean }>(`/api/learning/${img.id}/qualite`, json(q));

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
  /** Nombre de profils (1 = haut, 2 = double profil) et de creux trouvés par le profil dense ; null si non noté. */
  nbProfils?: 1 | 2 | null;
  creux?: number | null;
  profondeursMm: Array<number | null>;
  /** Fabricant et référence saisis dans l'échelle de la clé (null si non saisis). */
  fabRef?: { cle: string; fabricant: string; reference: string; scans: number } | null;
  /** Données corrigées par le formulaire rempli (null si aucun questionnaire) : valeurs corrigées et liste des corrections. */
  corrige?: {
    cleType: string | null;
    creux: number | null;
    nbProfils: number | null;
    marque: string | null;
    profondeursMm: Array<number | null>;
    corrections: string[];
    placements: string[];
    date: string;
    questionnaires: number;
  } | null;
}
/** Journal des saisies et modifications de l'utilisateur pour un scan (en base) ; sans attente ni erreur visible. */
export const noterAction = (imageId: string, type: string, details: unknown) => {
  void request<{ ok: boolean }>(`/api/learning/${imageId}/action`, json({ type, details })).catch(() => undefined);
};
/** Supprime un scan et toutes ses données en base (photo, placement, questionnaires, échelle, référence). */
export const supprimerScan = (imageId: string) => request<{ supprime: Record<string, number> }>(`/api/learning/scans/${imageId}`, { method: 'DELETE' });
/** Modifie un scan du rapport : valeurs réelles enregistrées avec ses placements manuels (élément « valeurs-reelles »). */
export const modifierScan = (imageId: string, valeurs: { cleTypeReel?: 'taillee' | 'ebauche'; creuxReel?: number; doubleProfil?: 'oui' | 'non'; profondeursReelles?: Array<number | null> }) =>
  placementsManuels(imageId, [{ element: 'valeurs-reelles', donnees: valeurs }]);
/** Profondeurs en mm de tous les scans enregistrés dans cleservia (plus récents d'abord). */
export const scanDepths = (limit: number | 'all' = 'all') => request<ScanDepths[]>(`/api/learning/profondeurs?limit=${limit}`);

/** Tout ce qui est enregistré en base pour un scan : photo, placement (mesures complètes), questionnaires. */
export interface ScanDetail {
  photo: Record<string, unknown> | null;
  placement: Record<string, unknown> | null;
  questionnaires: Array<Record<string, unknown>>;
  /** Saisies et modifications de l'utilisateur, dans l'ordre (table actions_utilisateur). */
  actions?: Array<{ created_at: string; type: string; details: unknown }>;
  /** Échelle saisie pour ce scan (table echelles_saisies). */
  echelle?: Record<string, unknown> | null;
  /** Placements faits à la main (table placements_manuels), un élément par ligne. */
  placementsManuels?: Array<{ element: string; idx: number; donnees: unknown; updated_at?: string }>;
}
export const scanDetail = (id: string) => request<ScanDetail>(`/api/learning/scans/${id}`);
/** État de la base cleservia : lignes par table, taille, et stockage par paliers (photos complètes, aperçus, archives). */
export interface BaseInfo {
  tables: Record<string, number>;
  tailleMo?: number;
  maxMo?: number;
  stockage?: {
    originaux: number; apercus: number; sansImage: number; originauxMo: number; apercusMo: number;
    gardeOriginaux: number; gardeApercus: number; archives: number; questionnairesArchives: number; scansTotal: number;
    /** Capacité estimée : scans enregistrables en tout, et encore enregistrables, avant que les plus anciens ne soient résumés. */
    scansMax?: number; scansRestants?: number;
  };
  reentrainement?: Reentrainement | null;
}
export const baseCounts = () => request<BaseInfo>('/api/learning/base');
/** Modèle réadapté sur les scans corrigés par leur formulaire : résumé, perceptron par perceptron. */
export interface Reentrainement {
  date: string;
  scans: number;
  exemples: number;
  remplaces: number;
  etendus: number;
  dureeMs: number;
  /** Scans enregistrés, scans corrigés par un formulaire, échelles saisies reprises. */
  scansTotal?: number;
  scansCorriges?: number;
  echelles?: number;
  /** mesure : perte logarithmique (reconnaissance) ou carré moyen de l'écart en log (réglage, ex. échelle). */
  perceptrons: Array<{ cle: string; exemples: number; decision: 'garde' | 'simple' | 'etendu'; perteAvant: number; perteApres: number; taille: 'simple' | 'etendu'; raison: string; mesure?: 'log' | 'carre' }>;
}
/** Réadapte maintenant le modèle sur tous les scans corrigés (peut prendre quelques secondes). */
export const reentrainer = () => request<{ reentrainement: Reentrainement | null }>('/api/learning/reentrainer', { method: 'POST' });

/** Adresse de l'export complet de cleservia (JSON : toutes les tables, sans images ni comptes). */
export const EXPORT_COMPLET = '/api/learning/export';

/** Lot de scans fictifs tirés des gabarits du catalogue (progression). */
export interface LotFictif {
  enCours: boolean;
  total: number;
  faits: number;
  erreurs: number;
  debut: string;
  fin?: string;
  buteeOk: number;
  pointeOk: number;
  creuxOk: number;
  reentrainement?: { remplaces?: number; scans?: number; erreur?: string } | null;
  derniere?: string;
}
export const lancerScansFictifs = (parEbauche: number, reentrainer = true) =>
  request<LotFictif>('/api/gabarits/scans-fictifs', json({ parEbauche, reentrainer }));
export const etatScansFictifs = () => request<LotFictif | null>('/api/gabarits/scans-fictifs').catch(() => null);

/** Échelle estimée d'une clé sans échelle saisie (pondération des échelles déjà saisies + perceptrons). */
export interface EchelleEstimee {
  mmPerPx: number;
  longueurMm: number;
  largeurMm: number | null;
  /** Échelles saisies sur des clés ressemblantes qui ont compté. */
  echantillons: number;
  /** Incertitude (± %). */
  incertitudePct: number;
  source: 'apprise' | 'typique';
  ecartXYPct: number | null;
}
/** Mesures de la clé qui servent à estimer ou apprendre l'échelle : cotes en px (le zoom), type, taille de la photo. */
export interface EchelleMesures {
  longueurPx: number;
  largeurPx: number | null;
  cleType: 'taillee' | 'ebauche' | null;
  nbProfils: number | null;
  photoW: number;
  photoH: number;
}
export const echelleEstimee = (m: EchelleMesures) => {
  const q = new URLSearchParams(Object.entries(m).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, String(v)]));
  return request<{ estimation: EchelleEstimee | null }>(`/api/learning/echelle-estimee?${q}`);
};
/** Échelle saisie par l'utilisateur sur un axe : enregistrée et apprise ; rend la nouvelle estimation. */
export const echelleSaisie = (img: ImageInfo, axe: 'x' | 'y', mm: number, m: EchelleMesures) =>
  request<{ appris: boolean; effets: string[]; estimation: EchelleEstimee | null }>(`/api/learning/${img.id}/echelle`, json({ axe, mm, ...m }));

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
    /** Sorties des perceptrons (null tant qu'ils n'ont rien appris). */
    perceptrons?: { buteeFiabilite: number | null; pointeFiabilite: number | null; miroir: number | null; retournee: number | null; echelle: number | null };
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

/** Fabricant et référence saisis par l'utilisateur (table fabricant_references de cleservia). */
export interface FabRef {
  cle: string;
  fabricant: string;
  reference: string;
  /** Nombre de scans associés à cette référence. */
  scans: number;
}
/** Référence saisie pour un scan (null si aucune). */
export const fabRefDuScan = (imageId: string) => request<{ reference: FabRef | null }>(`/api/fab-references/scan/${imageId}`);
/** Rattache le scan au fabricant et à la référence saisis ; la référence existante est retrouvée malgré la façon de l'écrire. */
export const associerFabRef = (imageId: string, fabricant: string, reference: string) =>
  request<FabRef & { maniere: 'exacte' | 'sans-fabricant' | 'faute-de-frappe' | 'nouvelle'; scansIds: string[] }>(`/api/fab-references/scan/${imageId}`, json({ fabricant, reference }));
