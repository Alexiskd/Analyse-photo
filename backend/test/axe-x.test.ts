import { test } from 'node:test';
import assert from 'node:assert/strict';
import { axeX } from '../src/analysis/mesure/axe-x';

test('axe X : collé au bas de la tête, parallèle au dos de la lame', () => {
  // Clé horizontale : tête x 10→60 (y 20→80), lame x 60→190 (y 50→80, dos en bas à y = 80).
  const w = 200, h = 100;
  const labels = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x >= 10 && x < 60 && y >= 20 && y < 82) || (x >= 60 && x < 190 && y >= 50 && y < 80)) labels[y * w + x] = 1;
  const seg = { width: w, height: h, scale: 1, labels, components: [] } as never;
  // n vers les dents = vers le haut de la photo (y décroissant).
  const al = { u: [1, 0], n: [0, -1], correctionDeg: 0, residuPx: 0.2, points: 100, attendus: 110, point: [120, 80] } as never;
  const a = axeX(seg, 1, [60, 60], [190, 60], al);
  assert.ok(a);
  // Bas de la tête à y ≈ 82 → décalage le long de n ≈ −22 depuis la butée (y = 60).
  assert.ok(Math.abs(a!.teteOffsetPx + 21.5) <= 1, `tête ${a!.teteOffsetPx}`);
  assert.ok(Math.abs(a!.origin[1] - 81.5) <= 1, `origine ${a!.origin[1]}`);
  assert.equal(a!.lengthPx, 130);
  assert.equal(a!.features.length, 6);
  // Décalage appris (+10 % de la largeur) : l'axe remonte vers les dents.
  const b = axeX(seg, 1, [60, 60], [190, 60], al, () => 0.1);
  assert.ok(b!.origin[1] < a!.origin[1]);
});
