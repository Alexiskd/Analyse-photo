import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ipDuVisiteur, ipsAutorisees, IP_PAR_DEFAUT } from '../src/auth/acces-ip';
import { cookieSession, hacher, lireCookie, lireJeton, normaliserReponse, signerJeton, verifier } from '../src/auth/crypto';
import { AJOUTS, SOCLE } from '../src/db/migrations';
import { csvDesProfondeurs } from '../src/rapport/csv';
import { reprendreAncienScan } from '../src/scan/ancien';
import { ScanInvalide, lireScan } from '../src/scan/validation';
import type { LigneRapport, Placement } from '../../shared/types';

// ───────────── Comptes ─────────────

test('auth : le format des mots de passe en base est conservé', () => {
  const h = hacher('motdepasse-atelier');
  assert.match(h, /^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  assert.ok(verifier('motdepasse-atelier', h));
  assert.ok(!verifier('autre', h));
  assert.ok(!verifier('x', 'pas-un-hache'));
});

test('auth : réponses aux questions comparées sans casse ni accents', () => {
  assert.equal(normaliserReponse('  Évry   Sur Seine '), 'evry sur seine');
});

test('auth : jeton de session signé, refusé s’il est modifié ou expiré', () => {
  const cle = Buffer.alloc(32, 7);
  const jeton = signerJeton({ sub: '12', nom: 'alexis', role: 'client' }, cle, 3600, 1_000_000);
  assert.equal(lireJeton(jeton, cle, 1_000_000)?.nom, 'alexis');
  assert.equal(lireJeton(jeton, Buffer.alloc(32, 8), 1_000_000), null, 'autre clé');
  assert.equal(lireJeton(jeton, cle, 1_000_000 + 3601 * 1000), null, 'expiré');
  const [e, c, s] = jeton.split('.');
  const faux = Buffer.from(JSON.stringify({ sub: '1', nom: 'admin123', role: 'admin', iat: 0, exp: 9e9 })).toString('base64url');
  assert.equal(lireJeton(`${e}.${faux}.${s}`, cle, 1_000_000), null, 'contenu modifié');
  assert.equal(lireJeton(`${e}.${c}`, cle), null);
});

test('auth : cookie de session httpOnly', () => {
  const c = cookieSession('abc.def.ghi', true);
  assert.match(c, /HttpOnly/);
  assert.match(c, /Secure/);
  assert.match(c, /SameSite=Lax/);
  assert.equal(lireCookie(`autre=1; ${c.split(';')[0]}`), 'abc.def.ghi');
  assert.match(cookieSession(null, false), /Max-Age=0/);
});

test('accès : adresses lues dans IP_AUTORISEES', () => {
  assert.deepEqual([...ipsAutorisees('1.2.3.4, ::ffff:5.6.7.8 ,')], ['1.2.3.4', '5.6.7.8']);
  assert.deepEqual([...ipsAutorisees(undefined)], [IP_PAR_DEFAUT]);
  assert.deepEqual([...ipsAutorisees('  ')], [IP_PAR_DEFAUT]);
  assert.equal(ipDuVisiteur({ headers: { 'cf-connecting-ip': '9.9.9.9' }, ip: '10.0.0.1' }), '9.9.9.9');
  assert.equal(ipDuVisiteur({ headers: {}, ip: '::ffff:10.0.0.1' }), '10.0.0.1');
});

// ───────────── Base ─────────────

test('migrations : ajouts seulement, aucune suppression ni renommage', () => {
  for (const sql of [SOCLE, AJOUTS]) {
    // Commentaires retirés, ainsi que la clause de clé étrangère « ON DELETE SET NULL » (ce n'est pas une suppression).
    const sansCommentaires = sql.replace(/--.*$/gm, '').replace(/ON DELETE SET NULL/g, '');
    assert.doesNotMatch(sansCommentaires, /\b(DROP|TRUNCATE|RENAME|DELETE)\b/i);
    assert.doesNotMatch(sansCommentaires, /ALTER\s+COLUMN/i);
    for (const instruction of sansCommentaires.split(';').map((s) => s.trim()).filter(Boolean))
      assert.match(instruction, /^(CREATE TABLE IF NOT EXISTS|CREATE (UNIQUE )?INDEX IF NOT EXISTS|ALTER TABLE \w+ ADD COLUMN IF NOT EXISTS)/, instruction);
  }
  assert.deepEqual(AJOUTS.match(/CREATE TABLE IF NOT EXISTS (\w+)/g), ['CREATE TABLE IF NOT EXISTS scan_mesures', 'CREATE TABLE IF NOT EXISTS modele_scan']);
});

test('anciens scans : profondeurs reprises telles quelles, en mm', () => {
  const a = reprendreAncienScan({ profil: { nbProfils: 2 } }, { mmPerPx: 0.05, profondeursReperesMm: [5.6123, null, 4.2], creux: [{ profondeurMm: 1 }] });
  assert.equal(a.doubleProfil, true);
  assert.deepEqual(a.creux.map((c) => [c.rang, c.profondeurMm]), [[1, 5.612], [2, 4.2]]);
  const b = reprendreAncienScan(null, { creux: [{ profondeurMm: 2.5 }, { profondeurMm: 3 }] });
  assert.deepEqual(b.creux.map((c) => c.profondeurMm), [2.5, 3]);
  assert.deepEqual(reprendreAncienScan(null, null), { doubleProfil: false, creux: [] });
});

// ───────────── Rapport ─────────────

const ligne = (m: Partial<LigneRapport>): LigneRapport => ({
  id: 'x', date: '2026-12-02T09:30:00.000Z', fabricant: 'Silca', reference: 'CA2', groupe: 'SILCA|CA2', type: 'taillee',
  valide: true, doubleProfil: false, creux: [], ancien: false, image: true, ...m,
});

test('CSV : profondeurs en mm seulement, une ligne par profil', () => {
  const csv = csvDesProfondeurs([
    ligne({ creux: [{ profil: 'haut', rang: 1, profondeurMm: 5.6 }, { profil: 'haut', rang: 2, profondeurMm: 4.123 }, { profil: 'bas', rang: 1, profondeurMm: null }] }),
    ligne({ fabricant: '=cmd', reference: 'a;b', type: 'ebauche', creux: [] }),
  ]);
  const lignes = csv.replace('\uFEFF', '').trim().split('\r\n');
  assert.equal(lignes[0], 'Date;Fabricant;Référence;Type;Profil;Creux 1 (mm);Creux 2 (mm)');
  assert.equal(lignes[1], '2026-12-02 09:30;Silca;CA2;Clé taillée;haut;5,600;4,123');
  assert.equal(lignes[2], '2026-12-02 09:30;Silca;CA2;Clé taillée;bas;;');
  assert.equal(lignes[3], `2026-12-02 09:30;'=cmd;"a;b";Ébauche;haut;;`);
  assert.doesNotMatch(csv, /px/);
});

// ───────────── Scan reçu ─────────────

const placement: Placement = {
  butee: { valeur: 100, manuel: false }, pointe: { valeur: 500, manuel: false },
  basLame: { valeur: 300, manuel: true }, hautLame: { valeur: 200, manuel: false },
  creux: [{ id: 'h1', profil: 'haut', x: 180, y: 240, manuel: false }], creuxFiges: false, doubleProfil: false,
};
const scan = {
  id: '3f2b8c1e-5d47-4a9b-8e21-0c6d7f9a1b23', largeur: 900, hauteur: 400, fabricant: ' Silca ', reference: 'CA2',
  echelle: { xMm: 27.4, yMm: null, sourceX: 'saisie', sourceY: 'aucune' },
  placementAuto: placement, placement, profil: { haut: [null, 12, 13], bas: [null, 40, 41] }, valide: true,
};

test('scan reçu : forme attendue acceptée, le reste refusé', () => {
  const lu = lireScan(scan);
  assert.equal(lu.fabricant, 'Silca');
  assert.equal(lu.placement.creux[0].y, 240);
  assert.throws(() => lireScan({ ...scan, id: '../../etc' }), ScanInvalide);
  assert.throws(() => lireScan({ ...scan, image: 'data:text/html;base64,AAAA' }), ScanInvalide);
  assert.throws(() => lireScan({ ...scan, echelle: { ...scan.echelle, xMm: -3 } }), ScanInvalide);
  assert.throws(() => lireScan({ ...scan, placement: { ...placement, butee: { valeur: 'x', manuel: false } } }), ScanInvalide);
  assert.throws(() => lireScan(null), ScanInvalide);
});
