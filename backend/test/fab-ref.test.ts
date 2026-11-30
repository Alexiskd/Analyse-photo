import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FabRefEntree, cleFabRef, distanceFrappe, normFabricant, normReference, resoudre } from '../src/analysis/references/fab-ref';

const entree = (fabricant: string, reference: string): FabRefEntree => {
  const f = normFabricant(fabricant), r = normReference(reference);
  return { cle: cleFabRef(f, r), fabricant, reference, fabricantNorm: f, referenceNorm: r };
};

test('fabricant et référence : majuscules, espaces, tirets, points, accents et suffixes de société ignorés', () => {
  assert.equal(normReference(' ca 2 '), 'CA2');
  assert.equal(normReference('Ca-2'), 'CA2');
  assert.equal(normReference('c.a_2'), 'CA2');
  assert.equal(normFabricant('silca'), 'SILCA');
  assert.equal(normFabricant('Silca S.p.A.'), 'SILCA');
  assert.equal(normFabricant('SILCA spa'), 'SILCA');
  assert.equal(normFabricant('Keyline - Bianchi'), 'KEYLINEBIANCHI');
  assert.equal(normFabricant('Fichet Sécurité'), 'FICHETSECURITE');
  assert.equal(normFabricant('JMA'), 'JMA');
  assert.equal(normFabricant(''), '');
});

test('saisies différentes de la même référence : un seul regroupement', () => {
  const base = [entree('Silca', 'CA2'), entree('JMA', 'TE-8D')];
  assert.equal(resoudre('SILCA', 'ca 2', base).entree?.cle, 'SILCA|CA2');
  assert.equal(resoudre('silca s.p.a', 'Ca-2', base).maniere, 'exacte');
  assert.equal(resoudre('jma', 'te8d', base).entree?.cle, 'JMA|TE8D');
  // Fabricant oublié : la seule référence de ce nom.
  assert.equal(resoudre('', 'CA2', base).maniere, 'sans-fabricant');
  // Faute de frappe : O/0, I/1, une lettre de trop ou de moins (référence assez longue).
  assert.equal(resoudre('JMA', 'TE-80', base).entree?.cle, 'JMA|TE8D');
  assert.equal(resoudre('Slica', 'TE8DD', [entree('Silca', 'TE8DD'), ...base]).entree?.cle, 'SILCA|TE8DD');
  assert.equal(resoudre('JMA', 'TE8', base).maniere, 'nouvelle');
  // Autre fabricant : nouvelle référence, même nom de référence.
  assert.equal(resoudre('Errebi', 'CA2', base).maniere, 'nouvelle');
});

test('faute de frappe ambiguë : pas de rapprochement hasardeux', () => {
  const base = [entree('Silca', 'UL050'), entree('Silca', 'UL051')];
  assert.equal(resoudre('Silca', 'UL052', base).maniere, 'nouvelle');
});

test('distance de frappe : une inversion de lettres compte pour une faute', () => {

  assert.equal(distanceFrappe('SLICA', 'SILCA'), 1);
  assert.equal(distanceFrappe('TE8D', 'TE8DD'), 1);
  assert.equal(distanceFrappe('CA2', 'CA2'), 0);
});
