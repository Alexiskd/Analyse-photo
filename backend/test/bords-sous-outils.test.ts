import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BORDS_SOUS_OUTILS, niveauxBords } from '../src/analysis/mesure/bords-sous-outils';
import { sommetsDents } from '../src/analysis/mesure/dents';

/** Profil de 400 repères : lame haute de 100 (pieds à 0), creux en V de 20 tous les 60 repères. */
function profil() {
  const hauteurs = Array.from({ length: 400 }, (_, i) => 100 - Math.max(0, 20 - Math.abs((i % 60) - 30) * 1.5));
  const bases = new Array(400).fill(0);
  return { hauteurs, bases };
}

test('bords : sans point isolé, dent la plus haute = maximum et côté plat = minimum (comme avant)', () => {
  const { hauteurs, bases } = profil();
  const n = niveauxBords(hauteurs, bases, { bladeH: 100, dosT: 0 })!;
  assert.equal(BORDS_SOUS_OUTILS.length, 10);
  assert.equal(n.haut, 100);
  assert.equal(n.bas, 0);
  assert.deepEqual(n.source, { haut: 'maximum', bas: 'minimum' });
  assert.equal(n.sousOutils.length, 10);
  assert.ok(n.sousOutils.every((v) => v >= 0 && v <= 1));
  assert.equal(n.sousOutils[4], 0, 'pas de pic isolé');
  assert.equal(n.sousOutils[8], 0, 'pas de pointe isolée');
  assert.ok(n.confiance >= 0.95, String(n.confiance));
});

test('bords : un halo de 2 repères au-dessus d’une dent ne remonte plus la ligne du haut', () => {
  const { hauteurs, bases } = profil();
  hauteurs[200] = 109;
  hauteurs[201] = 108;
  const n = niveauxBords(hauteurs, bases, { bladeH: 100, dosT: 0 })!;
  assert.equal(n.mesures.haut[0], 109, 'le maximum voit le halo');
  assert.equal(n.source.haut, 'robuste');
  assert.ok(Math.abs(n.haut - 100) <= 0.5, `ligne du haut ${n.haut}`);
  assert.ok(n.sousOutils[4] >= 0.5, `pic isolé ${n.sousOutils[4]}`);
  assert.ok(n.confiance < 0.8);
});

test('bords : une vraie dent plus haute que les autres (large) reste la dent la plus haute', () => {
  const { hauteurs, bases } = profil();
  for (let i = 230; i < 250; i++) hauteurs[i] = 108;
  const n = niveauxBords(hauteurs, bases, { bladeH: 100, dosT: 0 })!;
  assert.equal(n.haut, 108);
  assert.equal(n.source.haut, 'maximum');
});

test('bords : un reste d’ombre de 3 repères sous la lame ne descend plus le côté plat', () => {
  const { hauteurs, bases } = profil();
  bases[150] = -9;
  bases[151] = -10;
  bases[152] = -8;
  const n = niveauxBords(hauteurs, bases, { bladeH: 100, dosT: 0 })!;
  assert.equal(n.mesures.bas[0], -10);
  assert.equal(n.source.bas, 'robuste');
  assert.equal(n.bas, 0);
});

test('bords : double profil — le bas est la dent la plus basse du second bord, protégée d’une bavure', () => {
  const { hauteurs } = profil();
  // Bord du bas à dents : sommets à 0, creux qui remontent de 18.
  const bases = Array.from({ length: 400 }, (_, i) => Math.max(0, 18 - Math.abs(((i + 20) % 70) - 35) * 1.2));
  const net = niveauxBords(hauteurs, bases, { bladeH: 100, double: true })!;
  assert.equal(net.bas, 0);
  assert.equal(net.source.bas, 'minimum');
  bases[300] = -9;
  const bavure = niveauxBords(hauteurs, bases, { bladeH: 100, double: true })!;
  assert.equal(bavure.source.bas, 'robuste');
  assert.ok(Math.abs(bavure.bas) <= 0.5, `bas ${bavure.bas}`);
  assert.equal(niveauxBords([1, 2], [0, 0], { bladeH: 100 }), null);
});

test('dents : un sommet par intervalle entre deux fonds, au milieu du palier ; sans creux, pas de dent', () => {
  const { hauteurs } = profil();
  // Fonds des creux aux repères 30, 90, 150, …, 330.
  const fonds = [30, 90, 150, 210, 270, 330];
  const s = sommetsDents(hauteurs, 20, 368, fonds, 1);
  assert.equal(s.length, 7);
  // Paliers entre deux creux : de 44 à 76 → milieu 60, etc.
  assert.deepEqual(s.slice(1, 6), [60, 120, 180, 240, 300]);
  assert.deepEqual(sommetsDents(hauteurs, 20, 368, [], 1), []);
  // Un bout sans relief (le fond est au bord de la portion) ne donne pas de dent en plus.
  assert.equal(sommetsDents(hauteurs, 29, 368, [30, 90], 1).length, 2);
});

test('un profil : une ombre étalée sous la lame ne tire plus le côté bas sous le dos', () => {
  const n = 200;
  const hauteurs = Array.from({ length: n }, (_, i) => 100 - (i % 25 < 10 ? 20 : 0));
  // Dos à 10 px, ombre de 4 px plus bas sur 30 repères de suite (pas un point isolé).
  const bases = Array.from({ length: n }, (_, i) => (i > 80 && i < 110 ? 6 : 10));
  const nv = niveauxBords(hauteurs, bases, { bladeH: 90 })!;
  assert.equal(nv.bas, 10);
  assert.equal(nv.haut, 100);
});
