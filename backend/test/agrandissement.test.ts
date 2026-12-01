import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGRANDI_COTE, cadreCle, facteurAgrandissement } from '../src/analysis/detourage/agrandissement';

test('agrandissement : cadre de la clé (marge 10 %, bornée à la photo) et facteur borné à 4', () => {
  // Travail 100 × 50 à l'échelle 0,5 (photo 200 × 100) ; clé (composante 2) de x 20..59, y 10..29.
  const [w, h] = [100, 50];
  const labels = new Int32Array(w * h);
  for (let y = 10; y < 30; y++) for (let x = 20; x < 60; x++) labels[y * w + x] = 2;
  labels[0] = 1; // autre objet, ignoré
  const c = cadreCle(labels, w, h, 0.5, 2, 200, 100)!;
  // Clé dans la photo : x 40..120, y 20..60 ; marge max(16, 8) = 16.
  assert.deepEqual(c, { x: 24, y: 4, w: 112, h: 72 });
  assert.equal(cadreCle(labels, w, h, 0.5, 7, 200, 100), null);
  assert.equal(facteurAgrandissement(100, 50), 4);
  assert.ok(Math.abs(facteurAgrandissement(1200, 400) - AGRANDI_COTE / 1200) < 1e-9);
  assert.equal(facteurAgrandissement(AGRANDI_COTE, 300), 1, 'déjà assez grand : pas d’agrandissement');
});
