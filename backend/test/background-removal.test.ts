import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment } from '../src/analysis/segmentation';
import { rotateMask } from '../src/analysis/background-removal';

/** Masque alpha type remove.bg : clé plate (tête + lame) sur fond retiré. */
function keyAlpha(w: number, h: number) {
  const inKey = (x: number, y: number) => (x >= 300 && x < 600 && y >= 320 && y < 560) || (x >= 600 && x < 1400 && y >= 400 && y < 470);
  const alpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[y * w + x] = inKey(x, y) ? 255 : 0;
  return { alpha, inKey };
}

test('masque remove.bg : une seule clé, axe de la lame horizontal', () => {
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

test('remove.bg (Leonardo) : requête remove-bg en base64, masque tiré du PNG RGBA', async () => {
  const { removeBackground } = await import('../src/analysis/background-removal');
  const { fakeRemoveBgFetchFn } = await import('./helpers');
  const [w, h] = [400, 240];
  const rgb = new Uint8Array(w * h * 3).fill(210);
  for (let y = 100; y < 140; y++) for (let x = 60; x < 340; x++) rgb.fill(90, (y * w + x) * 3, (y * w + x) * 3 + 3);
  process.env.LEONARDO_API_KEY = 'cle-test';
  try {
    const { f, calls } = await fakeRemoveBgFetchFn();
    const alpha = await removeBackground(rgb, w, h, f);
    assert.equal(alpha.length, w * h);
    assert.ok(alpha[120 * w + 200] > 200 && alpha[20 * w + 20] < 50);
    const req = calls[0];
    assert.equal((req.init.headers as Record<string, string>).Authorization, 'Bearer cle-test');
    const body = JSON.parse(String(req.init.body));
    assert.equal(body.model, 'remove-bg');
    assert.equal(body.parameters.format, 'png');
    assert.equal(body.parameters.guidances.image_reference[0].image.type, 'BASE64');
  } finally {
    delete process.env.LEONARDO_API_KEY;
  }
});

test('remove.bg (Leonardo) : sans clé, erreur explicite', async () => {
  const { removeBackground } = await import('../src/analysis/background-removal');
  await assert.rejects(removeBackground(new Uint8Array(12), 2, 2), /LEONARDO_API_KEY/);
});
