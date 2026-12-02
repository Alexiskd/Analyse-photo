import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accesParIp, ipDuVisiteur, ipsAutorisees } from '../src/auth/acces-ip';

const appel = (headers: Record<string, string>, ip: string) => {
  let statut = 200, suite = false;
  const res = { status: (s: number) => ((statut = s), res), type: () => res, send: () => res } as never;
  accesParIp(ipsAutorisees(undefined))({ headers, ip } as never, res, () => (suite = true));
  return suite ? 200 : statut;
};

test('seule 90.127.137.6 passe (par défaut)', () => {
  assert.equal(appel({ 'cf-connecting-ip': '90.127.137.6' }, '10.0.0.1'), 200);
  assert.equal(appel({}, '::ffff:90.127.137.6'), 200);
  assert.equal(appel({ 'cf-connecting-ip': '1.2.3.4' }, '90.127.137.6'), 403);
  assert.equal(appel({}, '8.8.8.8'), 403);
});

test('liste réglable par IP_AUTORISEES', () => {
  const s = ipsAutorisees(' 1.2.3.4, 2a01:CB00::1 ');
  assert.ok(s.has('1.2.3.4') && s.has('2a01:cb00::1') && !s.has('90.127.137.6'));
  assert.equal(ipDuVisiteur({ headers: {}, ip: '::ffff:1.2.3.4' }), '1.2.3.4');
});
