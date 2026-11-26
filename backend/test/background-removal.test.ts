import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment } from '../src/analysis/mesure/segmentation';
import { rotateMask } from '../src/analysis/detourage/background-removal';

/** Masque alpha type gomme locale : clé plate (tête + lame) sur fond retiré. */
function keyAlpha(w: number, h: number) {
  const inKey = (x: number, y: number) => (x >= 300 && x < 600 && y >= 320 && y < 560) || (x >= 600 && x < 1400 && y >= 400 && y < 470);
  const alpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[y * w + x] = inKey(x, y) ? 255 : 0;
  return { alpha, inKey };
}

test('masque de la gomme locale : une seule clé, axe de la lame horizontal', () => {
  const [w, h] = [1600, 900];
  const { alpha, inKey } = keyAlpha(w, h);
  const seg = segment(alpha, w, h);
  assert.equal(seg.components.length, 1);
  assert.ok(Math.abs(seg.components[0].uy) < 0.02);
  const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
  assert.ok(at(1000, 435) && inKey(1000, 435));
  assert.ok(!at(100, 100));
});

test('rotation du masque : 4 quarts de tour reviennent au départ', () => {
  const [w, h] = [5, 3];
  const src = Uint8Array.from({ length: w * h }, (_, i) => i);
  let m = src;
  let [cw, ch] = [w, h];
  for (let k = 0; k < 4; k++) {
    m = rotateMask(m, cw, ch, true);
    [cw, ch] = [ch, cw];
  }
  assert.deepEqual(m, src);
});

