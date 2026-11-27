import { test } from 'node:test';
import assert from 'node:assert/strict';
import { typeFromStats, typeRule, typeSignature } from '../src/analysis/mesure/type-cle';

test('lot 12 : signature du type — taillée, ébauche, cran pris pour un creux', () => {
  const taillee = typeSignature({ creux: [{ depthPx: 20, score: 0.8 }, { depthPx: 25, score: 0.9 }, { depthPx: 15, score: 0.7 }], bladeH: 100, removedPercent: 12, marches: [{ kind: 'cran' }, { kind: 'dent' }, { kind: 'dent' }], cranScore: 0.9 });
  assert.equal(taillee.length, 8);
  assert.ok(typeRule(taillee) >= 0.5);
  const ebauche = typeSignature({ creux: [], bladeH: 100, removedPercent: 0 });
  assert.ok(typeRule(ebauche) < 0.5);
  const cran = typeSignature({ creux: [{ depthPx: 30, score: 0.6 }], bladeH: 100, removedPercent: 3 });
  assert.ok(typeRule(cran) < 0.5, 'un seul creux (cran) → ébauche');
  const faibles = typeSignature({ creux: [{ depthPx: 4, score: 0.36 }, { depthPx: 4, score: 0.38 }], bladeH: 100, removedPercent: 1 });
  assert.ok(typeRule(faibles) < 0.5, 'deux creux douteux → ébauche');
  assert.ok(typeRule(typeFromStats({ creux: 3, depthMax: 20, depthStd: 3, nominal: 100, removedPercent: 10 })) >= 0.5);
});
