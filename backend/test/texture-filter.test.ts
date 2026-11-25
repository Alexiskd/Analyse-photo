import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment } from '../src/analysis/segmentation';

/**
 * Clé claire et lisse sur fond sombre, avec une plaque à gros grain (autre texture) collée à la clé :
 * supprimer la texture de la plaque la retire du détourage sans toucher la clé.
 */
function photo(): { rgb: Uint8Array; w: number; h: number } {
  const w = 900, h = 500, rgb = new Uint8Array(w * h * 3);
  let s = 7;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    const key = x >= 150 && x < 750 && y >= 200 && y < 280;
    const plate = x >= 450 && x < 750 && y >= 280 && y < 400;
    let r = 35 + rnd() * 6, g = r, b = r + 3;
    if (key) { r = 200 + rnd() * 4; g = 185 + rnd() * 4; b = 140 + rnd() * 4; }
    if (plate) { const v = rnd() < 0.5 ? 120 : 230; r = v; g = v - 10; b = v - 30; }
    rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b;
  }
  return { rgb, w, h };
}

const inMask = (seg: ReturnType<typeof segment>, x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;

test('supprimer une texture : la plaque à gros grain est retirée, la clé reste', () => {
  const { rgb, w, h } = photo();
  const before = segment(rgb, w, h);
  const after = segment(rgb, w, h, { removeTextures: [[600, 340]] });
  assert.ok(after.removedTextures && after.removedTextures.count === 1);
  assert.ok(inMask(after, 300, 240), 'la clé reste détourée');
  assert.ok(inMask(after, 600, 240), 'la clé reste détourée au-dessus de la plaque');
  assert.ok(!inMask(after, 600, 340), 'la plaque est retirée');
  if (inMask(before, 600, 340)) assert.ok(after.removedTextures!.areaPx > 10000);
});
