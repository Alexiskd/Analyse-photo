/**
 * Suppression de l'arrière-plan par l'API Canva Connect (« Background Remover »).
 *
 * Flux (API en aperçu « preview », jeton OAuth d'un utilisateur Canva Pro / Teams) :
 *   1. POST /v1/asset-uploads            (photo JPEG brute) → job d'import, interrogé jusqu'à `success`
 *   2. POST /v1/image-transformations    { asset_id, transformations: [{ type: 'background_removal' }] }
 *   3. GET  /v1/image-transformations/:id jusqu'à `success` → `result.url` (PNG transparent, pleine résolution)
 *   4. Téléchargement du PNG ; le canal alpha devient le masque de la clé (background-removal.ts).
 *
 * Jeton : CANVA_ACCESS_TOKEN (4 h) ou, mieux, CANVA_REFRESH_TOKEN + CANVA_CLIENT_ID + CANVA_CLIENT_SECRET :
 * le jeton d'accès est alors renouvelé automatiquement. Chaque renouvellement renvoie un nouveau
 * refresh token, gardé en mémoire (voir /api/canva/connect pour en obtenir un).
 */
import { createHash, randomBytes } from 'node:crypto';

const API = 'https://api.canva.com/rest/v1';
export const CANVA_SCOPES = 'asset:read asset:write';

type Fetch = typeof fetch;

export interface CanvaConfig {
  clientId?: string;
  clientSecret?: string;
  accessToken?: string;
  refreshToken?: string;
  timeoutMs: number;
  pollMs: number;
}

export const canvaConfig = (): CanvaConfig => ({
  clientId: process.env.CANVA_CLIENT_ID || undefined,
  clientSecret: process.env.CANVA_CLIENT_SECRET || undefined,
  accessToken: process.env.CANVA_ACCESS_TOKEN || undefined,
  refreshToken: process.env.CANVA_REFRESH_TOKEN || undefined,
  timeoutMs: Number(process.env.CANVA_TIMEOUT_MS ?? 60_000),
  pollMs: Number(process.env.CANVA_POLL_MS ?? 300),
});

/** Jetons courants (mémoire du processus) : remplacent ceux des variables d'environnement une fois renouvelés. */
const tokens: { access?: string; refresh?: string; expiresAt: number } = { expiresAt: 0 };

export function resetCanvaTokens() {
  tokens.access = undefined;
  tokens.refresh = undefined;
  tokens.expiresAt = 0;
}

/** Canva est utilisable : un jeton d'accès, ou de quoi en obtenir un. */
export function canvaConfigured(cfg = canvaConfig()): boolean {
  return Boolean(tokens.access || cfg.accessToken || ((tokens.refresh || cfg.refreshToken) && cfg.clientId && cfg.clientSecret));
}

export class CanvaError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) {
    super(message);
  }
}

const basicAuth = (cfg: CanvaConfig) => 'Basic ' + Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');

/** POST /v1/oauth/token (corps x-www-form-urlencoded, authentification Basic). */
async function tokenRequest(cfg: CanvaConfig, params: Record<string, string>, f: Fetch) {
  if (!cfg.clientId || !cfg.clientSecret) throw new CanvaError('CANVA_CLIENT_ID / CANVA_CLIENT_SECRET manquants');
  const res = await f(`${API}/oauth/token`, {
    method: 'POST',
    headers: { Authorization: basicAuth(cfg), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; code?: string };
  if (!res.ok || !body.access_token) throw new CanvaError(`jeton Canva refusé (${body.error ?? body.code ?? res.status})`, body.code, res.status);
  tokens.access = body.access_token;
  if (body.refresh_token) tokens.refresh = body.refresh_token;
  tokens.expiresAt = Date.now() + (body.expires_in ?? 14_400) * 1000;
  return body;
}

/** Jeton d'accès valide (renouvelé 5 min avant expiration si un refresh token est disponible). */
export async function accessToken(cfg = canvaConfig(), f: Fetch = fetch, force = false): Promise<string> {
  const refresh = tokens.refresh ?? cfg.refreshToken;
  const canRefresh = Boolean(refresh && cfg.clientId && cfg.clientSecret);
  if (!force && tokens.access && (tokens.expiresAt - Date.now() > 300_000 || !canRefresh)) return tokens.access;
  if (canRefresh) {
    await tokenRequest(cfg, { grant_type: 'refresh_token', refresh_token: refresh! }, f);
    return tokens.access!;
  }
  if (cfg.accessToken && !force) return cfg.accessToken;
  throw new CanvaError('aucun jeton Canva valide (CANVA_ACCESS_TOKEN ou CANVA_REFRESH_TOKEN)');
}

// ---------- OAuth (code d'autorisation + PKCE) : obtenir le refresh token une seule fois ----------

const pending = new Map<string, { verifier: string; at: number }>();

/** Adresse d'autorisation Canva ; `state` relie le retour au code_verifier gardé en mémoire (10 min). */
export function authorizeUrl(redirectUri: string, cfg = canvaConfig()): string {
  if (!cfg.clientId) throw new CanvaError('CANVA_CLIENT_ID manquant');
  const verifier = randomBytes(64).toString('base64url');
  const state = randomBytes(24).toString('base64url');
  const now = Date.now();
  for (const [k, v] of pending) if (now - v.at > 600_000) pending.delete(k);
  pending.set(state, { verifier, at: now });
  const q = new URLSearchParams({
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 's256',
    scope: CANVA_SCOPES,
    response_type: 'code',
    client_id: cfg.clientId,
    state,
    redirect_uri: redirectUri,
  });
  return `https://www.canva.com/api/oauth/authorize?${q}`;
}

/** Échange le code de retour contre les jetons ; renvoie le refresh token à copier dans CANVA_REFRESH_TOKEN. */
export async function exchangeCode(code: string, state: string, redirectUri: string, cfg = canvaConfig(), f: Fetch = fetch) {
  const p = pending.get(state);
  if (!p) throw new CanvaError('état OAuth inconnu ou expiré : recommencez /api/canva/connect');
  pending.delete(state);
  const body = await tokenRequest(cfg, { grant_type: 'authorization_code', code, code_verifier: p.verifier, redirect_uri: redirectUri }, f);
  return { refreshToken: body.refresh_token ?? '', expiresIn: body.expires_in ?? 14_400 };
}

// ---------- Appels API ----------

interface Job {
  id?: string;
  status: 'in_progress' | 'success' | 'failed';
  error?: { code: string; message: string };
  asset?: { id: string };
  result?: { asset?: { id: string }; url?: string };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Appel authentifié ; un 401 déclenche un seul renouvellement du jeton puis une nouvelle tentative. */
async function call(path: string, init: RequestInit, cfg: CanvaConfig, f: Fetch, deadline: number): Promise<{ job: Job }> {
  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(cfg, f, attempt > 0);
    const left = Math.max(1000, deadline - Date.now());
    const res = await f(`${API}${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(left),
    });
    if (res.status === 401 && attempt === 0 && (tokens.refresh ?? cfg.refreshToken)) continue;
    const body = (await res.json().catch(() => ({}))) as { job?: Job; code?: string; message?: string };
    if (!res.ok || !body.job) throw new CanvaError(`Canva ${path} : ${body.code ?? res.status}${body.message ? ` — ${body.message}` : ''}`, body.code, res.status);
    return { job: body.job };
  }
}

/** Interroge un job asynchrone jusqu'à `success` / `failed` ou l'échéance. */
async function poll(path: string, job: Job, cfg: CanvaConfig, f: Fetch, deadline: number): Promise<Job> {
  while (job.status === 'in_progress') {
    if (!job.id) throw new CanvaError('job Canva sans identifiant');
    if (Date.now() + cfg.pollMs > deadline) throw new CanvaError('délai Canva dépassé', 'timeout');
    await sleep(cfg.pollMs);
    job = (await call(`${path}/${job.id}`, { method: 'GET' }, cfg, f, deadline)).job;
  }
  if (job.status === 'failed') throw new CanvaError(`Canva : ${job.error?.code ?? 'échec'}${job.error?.message ? ` — ${job.error.message}` : ''}`, job.error?.code);
  return job;
}

/**
 * Envoie une image (JPEG/PNG) à Canva et renvoie le PNG à fond transparent produit par le Background Remover.
 * Lève CanvaError en cas d'échec (quota, pas de sujet trouvé, droits manquants…).
 */
export async function canvaRemoveBackground(image: Buffer, name = 'cle-analyse', cfg = canvaConfig(), f: Fetch = fetch): Promise<Buffer> {
  const deadline = Date.now() + cfg.timeoutMs;
  const safeName = name.slice(0, 50) || 'cle';
  // 1. Import de la photo comme asset Canva.
  let upload = (
    await call(
      '/asset-uploads',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Asset-Upload-Metadata': JSON.stringify({ name_base64: Buffer.from(safeName).toString('base64') }),
        },
        body: new Uint8Array(image),
      },
      cfg,
      f,
      deadline,
    )
  ).job;
  upload = await poll('/asset-uploads', upload, cfg, f, deadline);
  const assetId = upload.asset?.id;
  if (!assetId) throw new CanvaError('import Canva sans asset');
  // 2-3. Transformation « background_removal ».
  let tr = (
    await call(
      '/image-transformations',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset_id: assetId, name: `${safeName.slice(0, 40)} sans fond`, transformations: [{ type: 'background_removal' }] }),
      },
      cfg,
      f,
      deadline,
    )
  ).job;
  tr = await poll('/image-transformations', tr, cfg, f, deadline);
  const url = tr.result?.url;
  if (!url) throw new CanvaError('résultat Canva sans URL pleine résolution');
  // 4. Téléchargement du PNG transparent (URL temporaire signée, sans jeton).
  const png = await f(url, { signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now())) });
  if (!png.ok) throw new CanvaError(`téléchargement du résultat Canva : HTTP ${png.status}`);
  return Buffer.from(await png.arrayBuffer());
}
