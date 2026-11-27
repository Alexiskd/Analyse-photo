import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criteriaDistances, criteriaVector, rankReferences, REF_FEATURES, type RefInfo, type RefSample } from '../src/analysis/references/reference-model';

const info = (r: string): RefInfo => ({ reference: r, libelle: r, marque: null, longueurMm: null, largeurMm: null, creux: null, echantillons: 1 });
const sample = (r: string, pos: number, taper: number): RefSample => ({
  reference: r, signature: null, ratio: 0.25, profil: null, cleType: 'ebauche', longueurMm: null, largeurMm: null, creux: null,
  cran: [0.5, 1, 0, 0.4, 0, pos], bout: [taper, taper, 0, 0.05],
});

test('lot 7 : cran et bout départagent deux références de mêmes proportions', () => {
  const q = { signature: null, ratio: 0.25, profil: null, cleType: 'ebauche' as const, longueurMm: null, largeurMm: null, creux: null, cran: [0.5, 1, 0, 0.4, 0, 0.3], bout: [0.2, 0.2, 0, 0.05] };
  const ranked = rankReferences(q, [sample('A', 0.3, 0.2), sample('B', 0.38, 0.8)], [info('A'), info('B')]);
  assert.equal(ranked[0].reference, 'A');
  assert.equal(REF_FEATURES.length, 7);
  const v = criteriaVector(criteriaDistances(q, sample('B', 0.38, 0.8)));
  assert.equal(v.length, 7);
  assert.ok(v[5] > 0 && v[6] > 0);
});

test('lot 7 : pré-filtre au-delà de 80 échantillons, bonne référence gardée', () => {
  const samples: RefSample[] = [], refs: RefInfo[] = [];
  for (let i = 0; i < 120; i++) {
    samples.push({ ...sample(`R${i}`, 0.1 + i * 0.004, 0.5), ratio: 0.2 + i * 0.002 });
    refs.push(info(`R${i}`));
  }
  const q = { signature: null, ratio: 0.2 + 77 * 0.002, profil: null, cleType: 'ebauche' as const, longueurMm: null, largeurMm: null, creux: null, cran: [0.5, 1, 0, 0.4, 0, 0.1 + 77 * 0.004], bout: [0.5, 0.5, 0, 0.05] };
  const t = performance.now();
  const ranked = rankReferences(q, samples, refs);
  assert.equal(ranked[0].reference, 'R77');
  assert.ok(performance.now() - t < 50, 'moins de 50 ms');
});
