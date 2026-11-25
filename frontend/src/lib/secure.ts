/**
 * Session chiffrée avec le serveur : ECDH P-256 (WebCrypto), clé AES-256-GCM dérivée par HKDF-SHA-256.
 * Le sel = identifiant de session + racines de l'équation du second degré reçue (a·t² + b·t + c = 0).
 * Les réponses JSON arrivent en `{ jwe }` (JWE compact, A256GCM) et sont déchiffrées ici.
 */

interface Session {
  id: string;
  key: CryptoKey;
  exp: number;
}

let pending: Promise<Session | null> | null = null;
let current: Session | null = null;

const b64u = (b: ArrayBuffer | Uint8Array) => {
  const bytes = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** Racines (valeur absolue) de a·t² + b·t + c = 0 : même calcul que le serveur. */
export function quadraticRoots(a: number, b: number, c: number): [number, number] | null {
  const delta = b * b - 4 * a * c;
  if (!a || delta < 0) return null;
  return [Math.abs((-b + Math.sqrt(delta)) / (2 * a)), Math.abs((-b - Math.sqrt(delta)) / (2 * a))];
}

async function handshake(): Promise<Session | null> {
  if (!globalThis.crypto?.subtle) return null; // contexte non sécurisé (http hors localhost) : JSON en clair
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pub = await crypto.subtle.exportKey('raw', pair.publicKey);
  const res = await fetch('/api/secure/handshake', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ publicKey: b64u(pub) }),
  });
  if (!res.ok) return null;
  const h = (await res.json()) as { id: string; serverPublicKey: string; quadratic: { a: number; b: number; c: number }; expiresIn: number };
  const roots = quadraticRoots(h.quadratic.a, h.quadratic.b, h.quadratic.c);
  if (!roots) return null;
  const serverKey = await crypto.subtle.importKey('raw', unb64u(h.serverPublicKey), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: serverKey }, pair.privateKey, 256);
  const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const enc = new TextEncoder();
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(`${h.id}|${roots[0].toFixed(6)}|${roots[1].toFixed(6)}`), info: enc.encode('analyse-photo/jwe') },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  return { id: h.id, key, exp: Date.now() + h.expiresIn * 1000 - 60_000 };
}

/** Session courante (ouverte au premier appel, renouvelée à l'expiration) ; null = chiffrement indisponible. */
export async function session(): Promise<Session | null> {
  if (current && current.exp > Date.now()) return current;
  pending ??= handshake()
    .catch(() => null)
    .then((s) => {
      current = s;
      pending = null;
      return s;
    });
  return pending;
}

/** Session refusée par le serveur (redémarrage) : nouvelle poignée de main au prochain appel. */
export const resetSession = () => {
  current = null;
};

/** JWE compact (dir / A256GCM) → objet JSON. */
export async function decryptJwe<T>(token: string, key: CryptoKey): Promise<T> {
  const [header, , iv, ct, tag] = token.split('.');
  const data = new Uint8Array([...unb64u(ct), ...unb64u(tag)]);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv), additionalData: new TextEncoder().encode(header) }, key, data);
  return (JSON.parse(new TextDecoder().decode(plain)) as { d: T }).d;
}
