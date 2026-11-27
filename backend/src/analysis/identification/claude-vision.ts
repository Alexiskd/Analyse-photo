/**
 * Reconnaissance de l'ébauche par Claude (API Anthropic, facultative) : deuxième source, utilisée quand Google Cloud
 * Vision n'a pas de clé, a atteint sa limite ou n'a rien reconnu. Claude ne reçoit que la SILHOUETTE de la clé (forme
 * pleine sur fond blanc) et ses proportions mesurées : aucun texte gravé n'est visible, la marque et la référence sont
 * proposées d'après le contour seul. Active seulement si ANTHROPIC_API_KEY est définie ; limite mensuelle réglable.
 * La clé n'est jamais renvoyée au navigateur ni écrite dans les journaux. Partie pure testable sans réseau.
 */
import { MARQUES } from './marques-references';
import { ServiceError, limiteEnv } from './service-externe';

const ENDPOINT = 'https://api.anthropic.com/v1/messages';
const VERSION = '2023-06-01';
const TIMEOUT_MS = 20000;

/** Modèle par défaut : le plus rapide et le moins cher, accepte les images. Réglable par ANTHROPIC_MODEL. */
export const CLAUDE_MODELE_DEFAUT = 'claude-haiku-5-5';
export const claudeKey = (): string | null => process.env.ANTHROPIC_API_KEY?.trim() || null;
export const claudeModele = (): string => process.env.ANTHROPIC_MODEL?.trim() || CLAUDE_MODELE_DEFAUT;
/** Photos envoyées à Claude par mois avant de passer à l'outil de l'app. Réglable par ANTHROPIC_LIMITE (0 : jamais Claude). */
export const CLAUDE_LIMITE_DEFAUT = 500;
export const claudeLimite = (env: string | undefined = process.env.ANTHROPIC_LIMITE) => limiteEnv(env, CLAUDE_LIMITE_DEFAUT);

/** Liens de la console Claude (clé, facturation, limites). */
export const CLAUDE_LIENS = {
  console: 'https://platform.claude.com/',
  cle: 'https://platform.claude.com/docs/en/get-api-key',
  limites: 'https://platform.claude.com/docs/en/api/rate-limits',
};

export class ClaudeError extends ServiceError {
  constructor(message: string, lien: string = CLAUDE_LIENS.console, quota = false) {
    super(message, lien, quota);
    this.name = 'ClaudeError';
  }
}

/** Proportions de la clé mesurées sur la photo (sans unité), données à Claude avec la silhouette. */
export interface MesuresContour {
  /** Longueur totale ÷ largeur de la lame. */
  longueurSurLame: number;
  /** Largeur de la tête ÷ largeur de la lame. */
  teteSurLame: number;
  /** Longueur de la lame (butée → pointe) ÷ longueur totale. */
  lameSurLongueur: number;
  /** Cotes en mm si l'échelle est connue. */
  longueurMm?: number | null;
  largeurLameMm?: number | null;
}

export interface ClaudeReconnu {
  marque: string | null;
  reference: string | null;
  /** Confiance annoncée par Claude, 0 → 1. */
  confiance: number;
  raison: string;
}

const SYSTEME =
  'Tu es un expert des ébauches de clés plates (catalogues Silca, JMA, Errebi, Keyline, Ilco). On te montre la silhouette ' +
  "d'une clé : forme pleine sombre sur fond blanc, lame à l'horizontale. Aucun texte n'est visible : tu identifies " +
  "l'ébauche uniquement par son contour (forme de la tête, trou d'anneau, épaulement ou cran de butée, proportions de la " +
  'lame, forme de la pointe). Les dents taillées dans la lame sont propres à chaque clé : ne t’en sers pas. ' +
  'Réponds uniquement par un objet JSON, sans texte autour : ' +
  '{"marque": string|null, "reference": string|null, "confiance": nombre entre 0 et 1, "raison": string}. ' +
  '« marque » : fabricant de la serrure ou de l’ébauche. « reference » : référence d’ébauche (par exemple chez Silca ou ' +
  'JMA). N’invente rien : si le contour ne suffit pas, mets null et une confiance basse. « raison » : une phrase courte.';

/** Corps de la requête Messages : silhouette (PNG, base64) puis proportions mesurées et marques connues de l'app. */
export function claudeRequest(pngBase64: string, mesures: MesuresContour | null, modele: string = claudeModele()) {
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const m = mesures
    ? `Proportions mesurées : longueur totale ÷ largeur de lame = ${r2(mesures.longueurSurLame)} ; largeur de tête ÷ largeur de lame = ${r2(mesures.teteSurLame)} ; ` +
      `longueur de lame ÷ longueur totale = ${r2(mesures.lameSurLongueur)}` +
      (mesures.longueurMm ? ` ; longueur totale ${r2(mesures.longueurMm)} mm` : '') +
      (mesures.largeurLameMm ? ` ; largeur de lame ${r2(mesures.largeurLameMm)} mm` : '') +
      '.'
    : '';
  const marques = MARQUES.map((x) => x.nom).join(', ');
  return {
    model: modele,
    max_tokens: 300,
    system: SYSTEME,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: pngBase64 } },
          { type: 'text', text: `${m}\nMarques connues de l'application : ${marques}.\nQuelle est la marque et la référence de cette ébauche ? JSON uniquement.` },
        ],
      },
    ],
  };
}

interface ClaudeResponse {
  content?: Array<{ type?: string; text?: string }>;
  error?: { type?: string; message?: string; details?: { error_code?: string } };
}

/** Réponse de Claude → marque, référence, confiance. Tolère du texte autour de l'objet JSON ; réponse illisible : rien. */
export function lireReponseClaude(json: unknown): ClaudeReconnu {
  const texte = ((json as ClaudeResponse)?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
  const a = texte.indexOf('{'), b = texte.lastIndexOf('}');
  let d: Record<string, unknown> = {};
  try {
    if (a >= 0 && b > a) d = JSON.parse(texte.slice(a, b + 1)) as Record<string, unknown>;
  } catch {
    d = {};
  }
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() && !/^(null|inconnue?|unknown|n\/a|aucune?)$/i.test(v.trim()) ? v.trim().slice(0, max) : null);
  const c = typeof d.confiance === 'number' && Number.isFinite(d.confiance) ? d.confiance : 0;
  return {
    marque: str(d.marque, 40),
    reference: str(d.reference, 24),
    // Confiance donnée en pourcentage (« 70 ») ramenée entre 0 et 1.
    confiance: Math.round(Math.min(1, Math.max(0, c > 1 ? c / 100 : c)) * 100) / 100,
    raison: str(d.raison, 200) ?? '',
  };
}

/** Refus de l'API traduit : clé invalide, crédit ou limite de dépense, débit, modèle inconnu, surcharge. */
export function erreurClaude(status: number, body: unknown): ClaudeError {
  const e = (body as ClaudeResponse)?.error;
  const m = e?.message ?? '';
  if (status === 401) return new ClaudeError('clé Claude invalide ou expirée', CLAUDE_LIENS.cle);
  if (status === 402 || /credit balance|billing/i.test(m)) return new ClaudeError('crédit Claude épuisé ou paiement à régler', CLAUDE_LIENS.console, true);
  if (status === 429 || /spend limit|usage limits/i.test(m) || e?.details?.error_code === 'enforced_spend_limit_reached')
    return new ClaudeError('limite Claude atteinte (débit ou plafond de dépense)', CLAUDE_LIENS.limites, true);
  if (status === 403) return new ClaudeError('clé Claude sans accès à ce modèle', CLAUDE_LIENS.console);
  if (status === 404) return new ClaudeError(`modèle Claude inconnu (variable ANTHROPIC_MODEL : ${claudeModele()})`, CLAUDE_LIENS.console);
  if (status === 529 || status >= 500) return new ClaudeError('Claude momentanément indisponible');
  return new ClaudeError(`Claude a répondu ${status}${m ? ` (${m.slice(0, 120)})` : ''}`);
}

/** Demande à Claude la marque et la référence d'après la silhouette (PNG). Erreur lisible si l'API refuse ou tarde. */
export async function lireClaude(silhouettePng: Buffer, mesures: MesuresContour | null, key: string, fetchImpl: typeof fetch = fetch): Promise<ClaudeReconnu> {
  let res: Response;
  try {
    res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': VERSION },
      body: JSON.stringify(claudeRequest(silhouettePng.toString('base64'), mesures)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new ClaudeError((e as Error).name === 'TimeoutError' ? 'Claude n’a pas répondu à temps' : 'Claude injoignable');
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw erreurClaude(res.status, body);
  return lireReponseClaude(body);
}
