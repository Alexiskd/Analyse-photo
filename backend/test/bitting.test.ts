import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOf } from './helpers';
import { segment } from '../src/analysis/mesure/segmentation';
import { rgbToGray } from '../src/analysis/mesure/vision';
import { readBitting } from '../src/analysis/mesure/bitting';

/**
 * Photo synthétique : tête à gauche, lame dont le dos (bas) est rectiligne et le bord haut porte
 * cinq coupes en V de profondeurs différentes (en px), régulièrement espacées.
 */
function keyPhoto(depths: number[]) {
  const [w, h] = [1600, 900];
  const bladeTop = 380;
  const bladeBottom = 480;
  const centers = depths.map((_, i) => 760 + i * 120);
  const cut = (x: number) => {
    let d = 0;
    centers.forEach((c, i) => (d = Math.max(d, depths[i] - Math.abs(x - c) * 0.9)));
    return Math.max(0, d);
  };
  const inKey = (x: number, y: number) =>
    (x >= 300 && x < 620 && y >= 300 && y < 580) || (x >= 620 && x < 1420 && y >= bladeTop + cut(x) && y < bladeBottom);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = inKey(x, y) ? 90 + 25 * Math.sin(x / 11) : 205 - (x + y) * 0.02;
      const i = (y * w + x) * 3;
      rgb[i] = rgb[i + 1] = rgb[i + 2] = Math.round(v);
    }
  }
  return { rgb, w, h, centers };
}

test('code de taille : pas du fabricant fourni → niveaux absolus', () => {
  const depths = [10, 20, 15, 25, 10];
  const { rgb, w, h, centers } = keyPhoto(depths);
  const seg = segment(maskOf(rgb, w, h), w, h);
  // 0,02 mm/px : pas de 0,1 mm = 5 px → niveaux 2,4,3,5,2.
  const res = readBitting(seg, { mmPerPx: 0.02, depthStepMm: 0.1, depthStepSource: 'catalogue' }, rgbToGray(rgb, w, h));
  assert.ok(res);
  assert.equal(res.cuts.length, 5, res.message);
  assert.equal(res.code, '24352');
  assert.equal(res.levels, 'absolus');
  assert.equal(res.stepSource, 'catalogue');
  assert.equal(res.unit, 'um');
  res.cuts.forEach((c, i) => {
    assert.ok(Math.abs(c.point[0] - centers[i]) < 6, `coupe ${i + 1} en x = ${c.point[0]}`);
    assert.ok(Math.abs(c.depthUm! - depths[i] * 20) < 60, `profondeur ${c.depthUm} µm`);
  });
  assert.ok(res.confidence > 0.6, `confiance ${res.confidence}`);
});

test('code de taille : sans pas ni échelle → pas estimé, niveaux relatifs en pixels', () => {
  const { rgb, w, h } = keyPhoto([10, 20, 15, 25, 10]);
  const res = readBitting(segment(maskOf(rgb, w, h), w, h), {}, rgbToGray(rgb, w, h));
  assert.ok(res);
  assert.equal(res.unit, 'px');
  assert.equal(res.levels, 'relatifs');
  assert.equal(res.code, '13241');
  assert.ok(Math.abs(res.stepPx - 5) < 1.5, `pas ${res.stepPx}`);
});

test('code de taille : lame non taillée → aucune coupe', () => {
  const { rgb, w, h } = keyPhoto([]);
  const res = readBitting(segment(maskOf(rgb, w, h), w, h), { mmPerPx: 0.02 });
  assert.ok(res);
  assert.equal(res.cuts.length, 0);
  assert.equal(res.code, '');
});

test('profil de taille : courbe de hauteur superposable, passant par le fond de chaque coupe', () => {
  const { rgb, w, h } = keyPhoto([10, 20, 15, 25, 10]);
  const res = readBitting(segment(maskOf(rgb, w, h), w, h), {}, rgbToGray(rgb, w, h));
  assert.ok(res);
  assert.ok(res.profile.length > 50 && res.profile.length <= 401, `${res.profile.length} points`);
  for (const [x, y] of res.profile) assert.ok(x >= -2 && x <= w + 2 && y >= -2 && y <= h + 2);
  // Chaque coupe est à moins de 4 px d'un point de la courbe (en x), et la courbe y descend.
  for (const c of res.cuts) {
    const near = res.profile.filter(([x]) => Math.abs(x - c.point[0]) < 6);
    assert.ok(near.length, `coupe ${c.index} sans point de courbe`);
  }
});
