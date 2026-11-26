import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RefInfo, RefSample, REF_PRIOR, criteriaDistances, learnWeights, rankReferences, readReference } from '../src/analysis/references/reference-model';

const fiche = (reference: string, creux: number, longueurMm: number, largeurMm: number): RefInfo => ({
  reference, libelle: reference, marque: null, longueurMm, largeurMm, creux, echantillons: 1,
});
const sample = (reference: string, creux: number, ratio: number, longueurMm: number, largeurMm: number): RefSample => ({
  reference, signature: null, ratio, profil: null, cleType: 'ebauche', longueurMm, largeurMm, creux,
});

test('lecture de référence : confusions OCR et faute de frappe tolérées', () => {
  assert.deepEqual(readReference('AB12', ['AB12', 'TE5']), { reference: 'AB12', exact: true, ecart: 0 });
  assert.equal(readReference('A8I2', ['AB12', 'TE5'])?.reference, 'AB12');
  assert.equal(readReference('XYZ999', ['AB12', 'TE5']), null);
});

test('creux : comparé seulement pour une clé taillée', () => {
  const s = sample('AB12', 5, 0.2, 30, 6);
  const q = { signature: null, ratio: 0.2, profil: null, longueurMm: 30, largeurMm: 6, creux: 3 };
  assert.equal(criteriaDistances({ ...q, cleType: 'taillee' }, s)[4], 2);
  assert.equal(criteriaDistances({ ...q, cleType: 'ebauche' }, s)[4], null);
});

test('reconnaissance : mêmes cotes, le nombre de creux départage', () => {
  const refs = [fiche('AB12', 5, 30, 6), fiche('AB13', 6, 30, 6)];
  const samples = [sample('AB12', 5, 0.2, 30, 6), sample('AB13', 6, 0.2, 30, 6)];
  const q = { signature: null, ratio: 0.2, profil: null, cleType: 'taillee' as const, longueurMm: 30.1, largeurMm: 6, creux: 6 };
  const m = rankReferences(q, samples, refs, REF_PRIOR);
  assert.equal(m[0].reference, 'AB13');
  assert.ok(m[0].score > m[1].score);
  // Clé enregistrée sous AB12 alors qu'AB13 sortait en tête : les poids bougent.
  assert.ok(learnWeights(q, samples, 'AB12', REF_PRIOR));
});
