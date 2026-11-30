import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cookieSession, hacher, lireCookie, lireJeton, normaliserReponse, signerJeton, verifier } from '../src/auth/auth-crypto';

test('connexion : mot de passe haché (scrypt) vérifié, mauvais mot de passe refusé', () => {
  const h = hacher('Secret-123');
  assert.ok(verifier('Secret-123', h));
  assert.ok(!verifier('secret-123', h));
  assert.ok(!verifier('Secret-123', 'md5$abc'));
});

test('connexion : réponses aux questions comparées sans casse, accents ni espaces en trop', () => {
  assert.equal(normaliserReponse('  Médor  le CHIEN '), 'medor le chien');
  assert.ok(verifier(normaliserReponse('medor le chien'), hacher(normaliserReponse('Médor  le chien'))));
});

test('connexion : jeton JWT signé, refusé s’il est altéré, signé avec une autre clé ou expiré', () => {
  const cle = Buffer.alloc(32, 7);
  const t0 = Date.UTC(2026, 10, 30, 12);
  const j = signerJeton({ sub: '4', nom: 'alexis', role: 'client' }, cle, 3600, t0);
  assert.equal(lireJeton(j, cle, t0 + 1000)?.nom, 'alexis');
  assert.equal(lireJeton(j, cle, t0 + 3601 * 1000), null);
  assert.equal(lireJeton(j, Buffer.alloc(32, 8), t0), null);
  const [h, c, s] = j.split('.');
  const faux = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(c, 'base64url').toString()), role: 'admin' })).toString('base64url');
  assert.equal(lireJeton(`${h}.${faux}.${s}`, cle, t0), null);
  // Jeton « alg: none » refusé.
  const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${c}.`;
  assert.equal(lireJeton(none, cle, t0), null);
});

test('connexion : cookie de session HttpOnly, SameSite=Lax, Secure en HTTPS, effacé à la déconnexion', () => {
  const c = cookieSession('abc', true);
  assert.match(c, /^ap_session=abc; Path=\/; HttpOnly; SameSite=Lax; Secure; Max-Age=\d+$/);
  assert.match(cookieSession(null, false), /Max-Age=0$/);
  assert.equal(lireCookie('a=1; ap_session=xyz; b=2'), 'xyz');
});
