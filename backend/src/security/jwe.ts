import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * JWT entièrement chiffré (JWE compact, RFC 7516) : alg « dir », enc « A256GCM ».
 * Clé de 256 bits = SHA-256 de JWT_SECRET (variable d'environnement). Sans JWT_SECRET, une clé aléatoire
 * est tirée au démarrage : les jetons ne survivent pas à un redémarrage du serveur.
 */
const secret = process.env.JWT_SECRET;
const KEY = secret ? createHash('sha256').update(secret).digest() : randomBytes(32);
if (!secret) console.warn('[jwe] JWT_SECRET absent : clé de chiffrement éphémère (jetons invalides après redémarrage).');

const b64u = (b: Buffer) => b.toString('base64url');
const HEADER = b64u(Buffer.from(JSON.stringify({ alg: 'dir', enc: 'A256GCM', typ: 'JWT', cty: 'JWT' })));

/** Charge utile → jeton JWE compact (en-tête..iv.chiffré.tag). */
export function encryptJwt(payload: Record<string, unknown>, key: Buffer = KEY): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(HEADER, 'ascii'));
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return [HEADER, '', b64u(iv), b64u(ct), b64u(cipher.getAuthTag())].join('.');
}

/** Jeton JWE compact → charge utile ; lève une erreur si le jeton est invalide, altéré ou expiré. */
export function decryptJwt<T = Record<string, unknown>>(token: string, key: Buffer = KEY): T {
  const parts = token.split('.');
  if (parts.length !== 5 || parts[0] !== HEADER || parts[1] !== '') throw new Error('Jeton invalide');
  const [, , iv, ct, tag] = parts;
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(parts[0], 'ascii'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  const json = Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
  const payload = JSON.parse(json) as T & { exp?: number };
  if (payload.exp && Date.now() / 1000 > payload.exp) throw new Error('Jeton expiré');
  return payload;
}
