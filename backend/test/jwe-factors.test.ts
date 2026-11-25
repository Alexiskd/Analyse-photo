import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decryptJwt, encryptJwt } from '../src/security/jwe';
import { randomQuadratic, rootFactors } from '../src/security/quadratic';

test('JWE : chiffré (coefficients absents du jeton), déchiffré à l’identique, altération refusée', () => {
  const token = encryptJwt({ a: 1, b: 8, c: 5 });
  assert.equal(token.split('.').length, 5);
  assert.ok(!token.includes('"b"') && !Buffer.from(token.split('.')[3], 'base64url').toString().includes('"b"'));
  assert.deepEqual(decryptJwt(token), { a: 1, b: 8, c: 5 });
  const parts = token.split('.');
  const ct = Buffer.from(parts[3], 'base64url');
  ct[0] ^= 1;
  parts[3] = ct.toString('base64url');
  assert.throws(() => decryptJwt(parts.join('.')));
});

test('équation par photo : deux racines réelles, facteurs X = |−4 + √11|, Y = |−4 − √11| pour 1, 8, 5', () => {
  const f = rootFactors({ a: 1, b: 8, c: 5 })!;
  assert.ok(Math.abs(f.x - (4 - Math.sqrt(11))) < 1e-12 && Math.abs(f.y - (4 + Math.sqrt(11))) < 1e-12);
  for (let k = 0; k < 500; k++) {
    const q = randomQuadratic();
    const r = rootFactors(q);
    assert.ok(r && r.x > 0 && r.y > 0, JSON.stringify(q));
  }
});
