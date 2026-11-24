import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment, segmentFromAlpha } from '../src/analysis/segmentation';
import { colorPalette } from '../src/analysis/palette';

/** Clé nickel (teinte chaude, texturée) sur papier neutre, avec ou sans ombre nette décalée de (12, 18) px. */
function photo(withShadow: boolean) {
  const [w, h] = [1600, 900];
  const inKey = (x: number, y: number) => (x >= 300 && x < 600 && y >= 320 && y < 560) || (x >= 600 && x < 1400 && y >= 400 && y < 470);
  const inShadow = (x: number, y: number) => withShadow && !inKey(x, y) && inKey(x - 12, y - 18);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (inKey(x, y)) {
        const v = 125 + 35 * Math.sin(x / 13) + 12 * Math.sin(y / 5);
        rgb[i] = Math.round(v * 1.08); rgb[i + 1] = Math.round(v); rgb[i + 2] = Math.round(v * 0.9);
        continue;
      }
      const k = inShadow(x, y) ? 0.6 : 1;
      const base = 205 - (x + y) * 0.01;
      rgb[i] = Math.round(base * k); rgb[i + 1] = Math.round(base * k); rgb[i + 2] = Math.round((base - 3) * k);
    }
  }
  return { rgb, w, h, inKey, inShadow };
}

test('palette : ombre nette présente → booléen vrai, ombre retirée, teintes séparées', () => {
  const { rgb, w, h } = photo(true);
  const seg = segment(rgb, w, h);
  const p = colorPalette(rgb, w, h, seg);
  assert.equal(p.ombrePresente, true, p.message);
  assert.equal(p.ombreSupprimee, true);
  assert.ok(p.ombre.length > 0);
  // Ombre ≈ fond × 0,6 ; clé plus chaude que le fond (r > b).
  const main = p.ombre.reduce((a, b) => (b.part > a.part ? b : a));
  assert.ok(Math.abs(main.ratio - 0.6) < 0.08, `ombre ×${main.ratio}`);
  const warm = p.cle.filter((s) => s.chroma[0] - s.chroma[2] > 0.03).reduce((a, s) => a + s.part, 0);
  assert.ok(warm > 60, `clé chaude ${warm} %`);
  assert.ok(p.fond.every((s) => Math.abs(s.chroma[0] - s.chroma[2]) < 0.01), 'fond neutre');
});

test('palette : suppression désactivée → ombre détectée mais gardée dans le détourage', () => {
  const { rgb, w, h } = photo(true);
  const seg = segment(rgb, w, h, { removeShadow: false });
  const p = colorPalette(rgb, w, h, seg);
  assert.equal(p.ombrePresente, true);
  assert.equal(p.ombreSupprimee, false);
  const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
  assert.ok(at(1000, 480), 'ombre gardée');
});

test('palette : sans ombre → booléen faux', () => {
  const { rgb, w, h } = photo(false);
  const p = colorPalette(rgb, w, h, segment(rgb, w, h));
  assert.equal(p.ombrePresente, false, p.message);
  assert.equal(p.ombre.length, 0);
});

test('masque IA (rembg) qui garde l’ombre : l’ombre est retirée par le même moteur', () => {
  const { rgb, w, h, inKey, inShadow } = photo(true);
  const alpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[y * w + x] = inKey(x, y) || inShadow(x, y) ? 255 : 0;
  const seg = segmentFromAlpha(alpha, w, h, rgb);
  assert.equal(seg.shadow?.present, true);
  assert.equal(seg.shadow?.removed, true);
  const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
  assert.ok(at(1000, 450) && !at(1000, 482), 'ombre IA retirée, clé gardée');
});
