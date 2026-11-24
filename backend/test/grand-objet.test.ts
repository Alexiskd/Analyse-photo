import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textureCut } from '../src/analysis/texture';

test('texture : un grand objet (≈ 450 000 px) ne fait pas déborder la pile', () => {
  const w = 1200, h = 800, n = w * h;
  const r = new Uint8Array(n), g = new Uint8Array(n), b = new Uint8Array(n), gr = new Uint8Array(n);
  const seed = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, inKey = x > 60 && x < w - 60 && y > 150 && y < h - 150;
    const v = inKey ? 190 + ((x * 7 + y * 3) % 9) : 40 + ((x * 13 + y * 5) % 23);
    r[i] = v; g[i] = inKey ? v - 15 : v; b[i] = inKey ? v - 60 : v; gr[i] = v;
    seed[i] = inKey ? 1 : 0;
  }
  assert.doesNotThrow(() => textureCut([r, g, b], { data: gr, width: w, height: h }, () => [45, 45, 45], seed));
});
