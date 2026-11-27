import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayAlpha } from '../src/analysis/detourage/display-mask';

const seg = (w: number, h: number, labels: number[]) => ({ width: w, height: h, scale: 1, labels: Int32Array.from(labels), components: [] });

test('masque d’affichage : seule la clé est gardée, bord adouci', () => {
  // 6 × 4 : clé (1) au centre, autre objet (2) dans un coin.
  const L = [
    2, 0, 0, 0, 0, 0,
    0, 1, 1, 1, 1, 0,
    0, 1, 1, 1, 1, 0,
    0, 0, 0, 0, 0, 0,
  ];
  const a = displayAlpha(seg(6, 4, L) as never, 1);
  assert.equal(a[0], 0, 'autre objet retiré');
  assert.ok(a[1 * 6 + 1] > 0 && a[1 * 6 + 1] < 255, 'contour adouci');
  assert.equal(a[3 * 6 + 5], 0, 'fond plein');
  const all = displayAlpha(seg(6, 4, L) as never, null);
  assert.ok(all[0] > 0, 'sans composante : tous les objets');
});
