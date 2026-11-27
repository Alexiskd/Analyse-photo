/**
 * Reconnaissance de l'ébauche par Google Cloud Vision (facultative) : la clé détourée est envoyée à WEB_DETECTION, qui
 * cherche les images qui lui ressemblent sur le web (forme de la tête, de la lame, des rainures) et rend les noms qui
 * les accompagnent ; la marque (fabricant) et la référence en sont tirées. Aucune lecture du texte gravé n'est demandée.
 * Active seulement si GOOGLE_VISION_KEY est définie ; sans clé, limite du mois atteinte ou Google indisponible, la source
 * suivante (Claude, puis l'outil de l'app) prend le relais. La clé n'est jamais renvoyée au navigateur ni écrite dans
 * les journaux. Partie pure (requête, lecture de la réponse, choix de la marque et de la référence) testable sans réseau.
 */
import { classify } from './ocr-text';
import { marqueConnue, referenceConnue } from './marquage';
import { ServiceError, limiteEnv } from './service-externe';

const ENDPOINT = 'https://vision.googleapis.com/v1/images:annotate';
/** Délai maximal de l'appel : au-delà, la source suivante prend le relais. */
const TIMEOUT_MS = 8000;

/** Liens directs de la console Google Cloud pour créer et régler la clé (affichés dans le rapport des scans). */
export const VISION_LIENS = {
  projet: 'https://console.cloud.google.com/projectcreate',
  facturation: 'https://console.cloud.google.com/billing',
  api: 'https://console.cloud.google.com/apis/library/vision.googleapis.com',
  cle: 'https://console.cloud.google.com/apis/credentials',
  budget: 'https://console.cloud.google.com/billing/budgets',
  /** Quotas et consommation de Cloud Vision sur le projet. */
  quotas: 'https://console.cloud.google.com/apis/api/vision.googleapis.com/quotas',
  utilisation: 'https://console.cloud.google.com/apis/api/vision.googleapis.com/metrics',
};

export const visionKey = (): string | null => process.env.GOOGLE_VISION_KEY?.trim() || null;

/**
 * Photos envoyées à Cloud Vision par mois avant de passer à la source suivante. Google offre 1000 unités par mois
 * (une photo = une unité WEB_DETECTION) : 950 laisse une marge. Réglable par GOOGLE_VISION_LIMITE (0 : jamais Google).
 */
export const LIMITE_DEFAUT = 950;
export const visionLimite = (env: string | undefined = process.env.GOOGLE_VISION_LIMITE) => limiteEnv(env, LIMITE_DEFAUT);

/** Refus de Google (voir ServiceError) ; lien par défaut : consommation de Cloud Vision. */
export class VisionError extends ServiceError {
  constructor(message: string, lien: string = VISION_LIENS.utilisation, quota = false) {
    super(message, lien, quota);
    this.name = 'VisionError';
  }
}

/** Un texte rendu par Google autour des images ressemblantes, avec son poids (0 → 1). */
export interface TexteWeb {
  text: string;
  poids: number;
  /** libelle : meilleure supposition de Google ; entite : sujet reconnu ; page : titre d'une page qui montre une image ressemblante. */
  origine: 'libelle' | 'entite' | 'page';
}

/** Corps de la requête : une image (base64), recherche des images ressemblantes uniquement (pas de lecture de texte). */
export function visionRequest(imageBase64: string) {
  return { requests: [{ image: { content: imageBase64 }, features: [{ type: 'WEB_DETECTION', maxResults: 20 }] }] };
}

interface VisionResponse {
  responses?: Array<{
    error?: { message?: string; code?: number };
    webDetection?: {
      bestGuessLabels?: Array<{ label?: string }>;
      webEntities?: Array<{ description?: string; score?: number }>;
      pagesWithMatchingImages?: Array<{ pageTitle?: string; url?: string }>;
    };
  }>;
  error?: { message?: string; code?: number; status?: string };
}

/** Poids d'un titre de page : une page seule ne suffit pas à retenir une marque, deux pages oui. */
const POIDS_PAGE = 0.35;

/** Textes d'une réponse WEB_DETECTION : supposition de Google, sujets reconnus (avec leur score), titres des pages. */
export function lireReponseVision(json: unknown): TexteWeb[] {
  const r = (json as VisionResponse)?.responses?.[0];
  if (!r) return [];
  if (r.error) throw new VisionError(r.error.message || `erreur ${r.error.code ?? ''}`.trim());
  const w = r.webDetection ?? {};
  const sansBalise = (t: string) => t.replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').trim();
  return [
    ...(w.bestGuessLabels ?? []).map((l) => ({ text: l.label ?? '', poids: 1, origine: 'libelle' as const })),
    ...(w.webEntities ?? []).map((e) => ({ text: e.description ?? '', poids: Math.min(1, Math.max(0.2, e.score ?? 0.3)), origine: 'entite' as const })),
    ...(w.pagesWithMatchingImages ?? []).map((p) => ({ text: sansBalise(p.pageTitle ?? ''), poids: POIDS_PAGE, origine: 'page' as const })),
  ].filter((t) => t.text.trim().length >= 2);
}

export interface WebReconnu {
  marque: string | null;
  reference: string | null;
  /** Confiance 0 → 1 (accord des textes rendus par Google). */
  confiance: number;
  /** Textes de Google qui ont servi (pour le rapport). */
  lus: string[];
}

/**
 * Marque et référence tirées des textes de Google. Chaque texte vote une fois, avec son poids, pour les marques connues
 * qu'il nomme et pour les références qu'il contient (mots voisins recollés : « UL 050 » → UL050). Une marque est retenue
 * à partir de 0,5 voix ; une référence connue (catalogue, équivalences) à partir de 0,35 ; une référence inconnue (motif
 * lettres + chiffres) seulement si deux textes au moins la donnent — un titre de page seul contient trop de faux motifs.
 */
export function reconnaitreWeb(textes: TexteWeb[]): WebReconnu {
  const marques = new Map<string, number>();
  const refs = new Map<string, number>();
  const motifs = new Map<string, { voix: number; n: number }>();
  const lus: string[] = [];
  for (const t of textes) {
    const mots = t.text.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^A-Z0-9-]+/).filter((m) => m.replace(/-/g, '').length >= 1);
    const colles = [...mots.filter((m) => m.length >= 2)];
    for (let i = 0; i + 1 < mots.length; i++) {
      colles.push(mots[i] + mots[i + 1]);
      if (i + 2 < mots.length) colles.push(mots[i] + mots[i + 1] + mots[i + 2]);
    }
    const m = new Set<string>();
    const r = new Set<string>();
    const f = new Set<string>();
    for (const c of colles) {
      const marque = marqueConnue(c);
      if (marque) m.add(marque.nom);
      const ref = referenceConnue(c);
      if (ref) r.add(ref);
    }
    // Motif lettres + chiffres d'au moins 4 caractères, jamais un nombre seul ni une marque.
    for (const c of mots) if (c.replace(/-/g, '').length >= 4 && classify(c) === 'reference' && !marqueConnue(c) && !referenceConnue(c)) f.add(c);
    for (const x of m) marques.set(x, (marques.get(x) ?? 0) + t.poids);
    for (const x of r) refs.set(x, (refs.get(x) ?? 0) + t.poids);
    for (const x of f) motifs.set(x, { voix: (motifs.get(x)?.voix ?? 0) + t.poids, n: (motifs.get(x)?.n ?? 0) + 1 });
    if ((m.size || r.size) && lus.length < 6) lus.push(t.text.slice(0, 80));
  }
  const top = <T>(map: Map<string, T>, voix: (v: T) => number) => [...map.entries()].sort((a, b) => voix(b[1]) - voix(a[1]))[0] ?? null;
  const tm = top(marques, (v) => v);
  const tr = top(refs, (v) => v);
  const tf = top(motifs, (v) => v.voix);
  const marque = tm && tm[1] >= 0.5 ? tm[0] : null;
  let reference: string | null = null;
  let voixRef = 0;
  if (tr && tr[1] >= 0.35) [reference, voixRef] = tr;
  else if (tf && tf[1].n >= 2 && tf[1].voix >= 0.7) [reference, voixRef] = [tf[0], tf[1].voix * 0.7];
  const confiance = Math.round((0.4 * Math.min(1, marque ? (tm?.[1] ?? 0) : 0) + 0.6 * Math.min(1, voixRef)) * 100) / 100;
  return { marque, reference, confiance, lus };
}

/** Refus de Google traduit (clé invalide, API non activée, facturation absente, quota) avec le lien de la console qui le règle. */
export function erreurVision(status: number, body: unknown): VisionError {
  const e = (body as VisionResponse)?.error;
  const m = e?.message ?? '';
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(m)) return new VisionError('API Cloud Vision non activée sur le projet Google', VISION_LIENS.api);
  if (/billing/i.test(m)) return new VisionError('facturation non activée sur le projet Google', VISION_LIENS.facturation);
  if (/API key not valid|API_KEY_INVALID/i.test(m)) return new VisionError('clé Google invalide', VISION_LIENS.cle);
  if (/blocked|referer|IP address|not authorized to use this API key|API_KEY_SERVICE_BLOCKED/i.test(m))
    return new VisionError('clé Google restreinte : autoriser « Cloud Vision API » et retirer les restrictions de site ou d’adresse', VISION_LIENS.cle);
  if (status === 429 || /quota|rate limit|RESOURCE_EXHAUSTED/i.test(`${m} ${e?.status ?? ''}`)) return new VisionError('quota Google dépassé', VISION_LIENS.quotas, true);
  return new VisionError(`Google a répondu ${status}${m ? ` (${m.slice(0, 120)})` : ''}`);
}

/** Cherche les images ressemblant à la clé (JPEG / PNG). Lève une erreur lisible si Google refuse ou ne répond pas à temps. */
export async function lireVision(image: Buffer, key: string, fetchImpl: typeof fetch = fetch): Promise<TexteWeb[]> {
  let res: Response;
  try {
    res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      // Clé en en-tête (pas dans l'adresse) : elle n'apparaît dans aucun journal d'accès.
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(visionRequest(image.toString('base64'))),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new VisionError((e as Error).name === 'TimeoutError' ? 'Google n’a pas répondu à temps' : 'Google injoignable');
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw erreurVision(res.status, body);
  return lireReponseVision(body);
}
