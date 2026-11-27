import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creuxFeatures, creuxRule, lameDescriptor } from '../src/analysis/mesure/creux-check';

test('lot 10 : un vrai creux passe, une rayure fine est écartée', () => {
  const vrai = creuxFeatures({ depth: 20, width: 40, prom: 20, leftSlope: 1, rightSlope: 0.9, x: 300 }, 100, 800);
  const rayure = creuxFeatures({ depth: 3, width: 3, prom: 1.5, leftSlope: 2, rightSlope: 0.3, x: 300 }, 100, 800);
  assert.ok(creuxRule(vrai) >= 0.7, `vrai ${creuxRule(vrai)}`);
  assert.ok(creuxRule(rayure) < 0.35, `rayure ${creuxRule(rayure)}`);
});

test('lot 10 : forme de lame depuis bout, cran et dos', () => {
  const l = lameDescriptor([0.4, 0.2, 0, 0.1, 0.5, 0], [0.6, 1, 0, 0.3, 0, 0.25], [0.01, 0, 0, 0, 0.9, 0.12]);
  assert.deepEqual(l, [0.12, 0.4, 0.2, 0.6, 0.25, 0.01]);
  assert.equal(lameDescriptor(null, null, null), null);
});
