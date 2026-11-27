import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestCran, marches } from '../src/analysis/mesure/cran';

/** Profil synthétique : tête haute (0 → 60), puis lame au niveau nominal 40 avec des dents / creux (créneaux). */
function profile(nb = 300) {
  const hi = new Float64Array(nb), lo = new Float64Array(nb);
  for (let k = 0; k < nb; k++) {
    lo[k] = k < 80 ? -10 : 0;
    if (k < 80) hi[k] = 60;
    else hi[k] = Math.floor((k - 80) / 20) % 2 ? 40 : 28; // dent (40) / creux (28)
  }
  return { hi, lo, nb };
}

test('outil à cran : le cran de butée est séparé des dents', () => {
  const { hi, lo, nb } = profile();
  const list = marches(hi, lo, nb, 40, 40);
  const cran = bestCran(list);
  assert.ok(cran, 'un cran trouvé');
  assert.ok(Math.abs(cran!.k - 80) <= 2, `cran à ${cran!.k}`);
  const dents = list.filter((m) => m.kind !== 'cran');
  assert.ok(dents.length >= 3, 'les montées des dents ne sont pas des crans');
  assert.equal(list.filter((m) => m.kind === 'cran').length, 1);
});

test('outil à cran : le perceptron peut écarter une marche', () => {
  const { hi, lo, nb } = profile();
  const list = marches(hi, lo, nb, 40, 40, () => 0);
  // Règle forte (≈ 1) mélangée à 0 → ≈ 0,5 : reste un cran mais avec un score plus bas.
  const c = bestCran(list);
  assert.ok(!c || c.score <= 0.55);
});
