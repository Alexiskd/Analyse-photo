import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refineEdgesFullRes } from '../src/analysis/detourage/edge-fullres';

/** Photo synthétique : métal clair (200) à gauche du bord réel x = 100,4, fond sombre (40) à droite. */
function scene(maskEdge: number, ramp: number) {
  const W = 200, H = 60;
  const rgb = new Uint8Array(W * H * 3);
  const alpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const g = 40 + 160 * Math.max(0, Math.min(1, 100.4 - x));
      rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = g;
      alpha[i] = Math.round(Math.max(0, Math.min(1, (maskEdge - x) / ramp)) * 255);
    }
  return { W, H, rgb, alpha };
}

test('détourage précis : le bord flou et décalé du masque agrandi revient au bord réel, au sous-pixel', () => {
  const { W, H, rgb, alpha } = scene(106, 6);
  assert.ok(refineEdgesFullRes(alpha, rgb, W, H, 0.5) > 0);
  const row = 30 * W;
  assert.equal(alpha[row + 99], 255);
  assert.ok(Math.abs(alpha[row + 100] - 102) <= 2, String(alpha[row + 100]));
  for (let x = 101; x < 110; x++) assert.equal(alpha[row + x], 0, `x = ${x}`);
});

test('détourage précis : sans contraste métal / fond, le masque est gardé tel quel', () => {
  const { W, H, rgb, alpha } = scene(106, 6);
  rgb.fill(120);
  const before = alpha.slice();
  assert.equal(refineEdgesFullRes(alpha, rgb, W, H, 0.5), 0);
  assert.deepEqual(alpha, before);
});
