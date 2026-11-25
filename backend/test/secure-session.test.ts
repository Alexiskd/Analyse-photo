import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openSession, getSession } from '../src/security/session';
import { encryptJwt } from '../src/security/jwe';
import { decryptJwe, quadraticRoots } from '../../frontend/src/lib/secure';

test('session ECDH : le navigateur (WebCrypto) déchiffre les réponses JWE du serveur', async () => {
  const subtle = globalThis.crypto.subtle;
  const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pub = Buffer.from(await subtle.exportKey('raw', pair.publicKey));
  const h = openSession(pub);
  const roots = quadraticRoots(h.quadratic.a, h.quadratic.b, h.quadratic.c)!;
  assert.ok(roots);
  const serverKey = await subtle.importKey('raw', Buffer.from(h.serverPublicKey, 'base64url'), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: serverKey }, pair.privateKey, 256);
  const hkdf = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const enc = new TextEncoder();
  const key = await subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(`${h.id}|${roots[0].toFixed(6)}|${roots[1].toFixed(6)}`), info: enc.encode('analyse-photo/jwe') },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const body = { code: '35241', cuts: [{ index: 1, depthUm: 380 }] };
  const token = encryptJwt({ d: body }, getSession(h.id)!.key);
  assert.deepEqual(await decryptJwe(token, key), body);
});

test('session : clé publique invalide refusée', () => {
  assert.throws(() => openSession(Buffer.alloc(10)));
});
