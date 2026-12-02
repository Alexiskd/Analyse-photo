import test from 'node:test';
import assert from 'node:assert/strict';
import { echellePage } from '../src/analysis/mesure/echelle-page';

test('page A4 entière (portrait et paysage) : 210 mm sur le petit côté, 297 mm sur le grand', () => {
  const p = echellePage(1414, 2000);
  assert.equal(p?.source, 'a4');
  assert.ok(Math.abs(p!.mmPerPx - 0.1485) < 0.0005);
  const l = echellePage(2000, 1414);
  assert.ok(Math.abs(l!.mmPerPx - p!.mmPerPx) < 1e-9);
});

test('photo aux proportions 4:3 ou 3:2 : pas une page, pas d’échelle', () => {
  assert.equal(echellePage(2000, 1500), null);
  assert.equal(echellePage(2000, 1333), null);
});

test('page rendue depuis le PDF : dimensions de la page en mm', () => {
  const p = echellePage(1414, 2000, { largeur: 210, hauteur: 297 });
  assert.equal(p?.source, 'pdf');
  assert.ok(Math.abs(p!.mmPerPx - 0.1485) < 0.0005);
  // Dimensions incohérentes avec l'image : ignorées, retour à la règle A4.
  assert.equal(echellePage(1000, 1000, { largeur: 210, hauteur: 297 }), null);
});
