/**
 * Briques de la connexion, sans dépendance (node:crypto) : mots de passe et réponses hachés en scrypt, jeton de
 * session JWT HS256, cookie de session. Le format des hachés est celui des comptes déjà en base : les mots de passe
 * actuels continuent de fonctionner. Fonctions pures.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const N = 16384, R = 8, P = 1, LONGUEUR = 64;
const MEMOIRE = 64 * 1024 * 1024;

/** Hache un secret (mot de passe ou réponse) : « scrypt$N$r$p$sel$hash » (hexadécimal). */
export function hacher(secret: string): string {
  const sel = randomBytes(16);
  const h = scryptSync(secret, sel, LONGUEUR, { N, r: R, p: P, maxmem: MEMOIRE });
  return `scrypt$${N}$${R}$${P}$${sel.toString('hex')}$${h.toString('hex')}`;
}

/** Vérifie un secret contre son haché (comparaison à temps constant). */
export function verifier(secret: string, hache: string): boolean {
  const p = hache.split('$');
  if (p.length !== 6 || p[0] !== 'scrypt') return false;
  try {
    const attendu = Buffer.from(p[5], 'hex');
    const h = scryptSync(secret, Buffer.from(p[4], 'hex'), attendu.length, { N: Number(p[1]), r: Number(p[2]), p: Number(p[3]), maxmem: MEMOIRE });
    return h.length === attendu.length && timingSafeEqual(h, attendu);
  } catch {
    return false;
  }
}

/** Réponse à une question personnelle ramenée à une forme stable (casse, accents, espaces). */
export function normaliserReponse(r: string): string {
  return r.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const b64u = (b: Buffer | string): string => Buffer.from(b).toString('base64url');

export interface Jeton {
  /** Identifiant de l'utilisateur. */
  sub: string;
  nom: string;
  role: 'admin' | 'client';
  iat: number;
  exp: number;
}

/** Jeton de session signé (JWT HS256). */
export function signerJeton(c: Omit<Jeton, 'iat' | 'exp'>, cle: Buffer, dureeS: number, maintenant = Date.now()): string {
  const iat = Math.floor(maintenant / 1000);
  const corps = `${b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64u(JSON.stringify({ ...c, iat, exp: iat + dureeS }))}`;
  return `${corps}.${b64u(createHmac('sha256', cle).update(corps).digest())}`;
}

/** Jeton de session vérifié (signature, algorithme, expiration) ; null s'il est faux ou expiré. */
export function lireJeton(jeton: string | undefined, cle: Buffer, maintenant = Date.now()): Jeton | null {
  const p = (jeton ?? '').split('.');
  if (p.length !== 3) return null;
  try {
    const entete = JSON.parse(Buffer.from(p[0], 'base64url').toString('utf8')) as { alg?: string };
    if (entete.alg !== 'HS256') return null;
    const signature = Buffer.from(p[2], 'base64url');
    const attendue = createHmac('sha256', cle).update(`${p[0]}.${p[1]}`).digest();
    if (signature.length !== attendue.length || !timingSafeEqual(signature, attendue)) return null;
    const c = JSON.parse(Buffer.from(p[1], 'base64url').toString('utf8')) as Jeton;
    if (!c.sub || !c.nom || typeof c.exp !== 'number' || c.exp * 1000 <= maintenant) return null;
    return c;
  } catch {
    return null;
  }
}

export const COOKIE = 'ap_session';
/** Durée d'une session (12 h). */
export const DUREE_SESSION_S = 12 * 3600;

/** Valeur d'un cookie dans l'en-tête Cookie. */
export function lireCookie(entete: string | undefined, nom = COOKIE): string | undefined {
  for (const part of (entete ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === nom) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/** En-tête Set-Cookie de la session : HttpOnly, SameSite=Lax, Secure en HTTPS ; jeton null = effacement. */
export function cookieSession(jeton: string | null, https: boolean): string {
  const base = `${COOKIE}=${jeton ? encodeURIComponent(jeton) : ''}; Path=/; HttpOnly; SameSite=Lax${https ? '; Secure' : ''}`;
  return `${base}; Max-Age=${jeton ? DUREE_SESSION_S : 0}`;
}

/** Mot de passe accepté : 8 à 128 caractères. */
export const mdpValide = (m: unknown): m is string => typeof m === 'string' && m.length >= 8 && m.length <= 128;
