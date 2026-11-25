import { createECDH, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { Quadratic, randomQuadratic, rootFactors } from './quadratic';

/**
 * Session chiffrée navigateur ↔ serveur : échange de clés ECDH P-256, clé AES-256 dérivée par HKDF-SHA-256.
 * Le sel HKDF mêle l'identifiant de session et les racines d'une équation du second degré tirée au hasard
 * (coefficients envoyés au navigateur, qui recalcule les mêmes racines) : la clé dépend des deux.
 * Les réponses JSON sont ensuite renvoyées en JWE compact (alg « dir », enc « A256GCM ») avec cette clé.
 */
export interface SecureSession {
  id: string;
  key: Buffer;
  exp: number;
}

const TTL = 12 * 3600 * 1000;
const MAX = 5000;
const sessions = new Map<string, SecureSession>();

/** Racines → octets du sel (même calcul côté navigateur : 6 décimales, « x|y »). */
export const quadraticSalt = (id: string, q: Quadratic) => {
  const f = rootFactors(q)!;
  return Buffer.from(`${id}|${f.x.toFixed(6)}|${f.y.toFixed(6)}`, 'utf8');
};

export function openSession(clientPublicKey: Buffer): { id: string; serverPublicKey: string; quadratic: Quadratic; expiresIn: number } {
  if (clientPublicKey.length !== 65 || clientPublicKey[0] !== 4) throw new Error('Clé publique P-256 non compressée (65 octets) attendue.');
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const shared = ecdh.computeSecret(clientPublicKey);
  const id = randomUUID();
  const quadratic = randomQuadratic();
  const key = Buffer.from(hkdfSync('sha256', shared, quadraticSalt(id, quadratic), Buffer.from('analyse-photo/jwe', 'utf8'), 32));
  // Purge : sessions expirées, puis les plus anciennes au-delà de MAX.
  const now = Date.now();
  for (const [k, s] of sessions) if (s.exp < now) sessions.delete(k);
  while (sessions.size >= MAX) sessions.delete(sessions.keys().next().value!);
  sessions.set(id, { id, key, exp: now + TTL });
  return { id, serverPublicKey: ecdh.getPublicKey().toString('base64url'), quadratic, expiresIn: TTL / 1000 };
}

export function getSession(id: string | undefined): SecureSession | null {
  if (!id) return null;
  const s = sessions.get(id);
  if (!s || s.exp < Date.now()) return null;
  return s;
}

/** Pour les tests. */
export const _randomKey = () => randomBytes(32);
