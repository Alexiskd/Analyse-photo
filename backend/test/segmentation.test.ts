import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rgbToGray } from '../src/analysis/vision';
import { segment, snapMarker } from '../src/analysis/segmentation';

/**
 * Photo synthétique : papier à éclairage non uniforme, clé plate (tête + lame dont le bord haut
 * porte des entailles en V, bord bas rectiligne) et ombre portée douce sous la clé.
 */
function keyPhoto(w: number, h: number) {
  const bladeTop = 400;
  const bladeBottom = 470;
  const notch = (x: number) => {
    // Entailles en V de 25 px de profondeur, tous les 80 px, entre x = 700 et x = 1340.
    if (x < 700 || x > 1340) return 0;
    const p = (x - 700) % 80;
    return Math.max(0, 25 - Math.abs(p - 40) * 1.2);
  };
  const inKey = (x: number, y: number) =>
    (x >= 300 && x < 600 && y >= 320 && y < 560) || (x >= 600 && x < 1400 && y >= bladeTop + notch(x) && y < bladeBottom);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 200 - (x + y) * 0.02; // dégradé d'éclairage
      // Ombre douce : plus sombre près de la clé, s'estompe sur ~12 px.
      if (!inKey(x, y)) for (let d = 2; d <= 12; d += 2) if (inKey(x - d / 2, y - d)) { v -= 20 - d * 1.5; break; }
      if (inKey(x, y)) v = 95 + 30 * Math.sin(x / 13);
      const i = (y * w + x) * 3;
      rgb[i] = rgb[i + 1] = rgb[i + 2] = Math.round(v);
    }
  }
  return { rgb, notch, bladeTop, bladeBottom };
}

test('détourage : la clé est isolée, le fond et l’ombre sont exclus', () => {
  const [w, h] = [1600, 900];
  const { rgb } = keyPhoto(w, h);
  const seg = segment(rgb, w, h);
  assert.equal(seg.components.length, 1);
  const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
  assert.ok(at(450, 440) && at(1000, 450), 'clé absente du masque');
  assert.ok(!at(100, 100) && !at(1500, 800), 'fond présent dans le masque');
  assert.ok(!at(1000, 485), 'ombre incluse dans le masque');
});

test('repère accroché : droit, d’un bord du contour à l’autre', () => {
  const [w, h] = [1600, 900];
  const { rgb, notch, bladeTop, bladeBottom } = keyPhoto(w, h);
  const seg = segment(rgb, w, h);
  const gray = rgbToGray(rgb, w, h);
  for (const x of [740, 780, 900, 1020]) {
    const res = snapMarker(seg, gray, [x, 430]);
    assert.ok(res, `pas de repère en x=${x}`);
    const [top, bottom] = res!.segment;
    assert.ok(Math.abs(top[0] - bottom[0]) < 1, `repère penché en x=${x}`);
    assert.ok(Math.abs(top[1] - (bladeTop + notch(x))) <= 2, `haut ${top[1]} ≠ ${bladeTop + notch(x)} (x=${x})`);
    assert.ok(Math.abs(bottom[1] - bladeBottom) <= 2, `bas ${bottom[1]} ≠ ${bladeBottom} (x=${x})`);
  }
  // Clic dans le creux d'une entaille (sur le papier) : le repère s'accroche quand même à la lame.
  const inNotch = snapMarker(seg, gray, [740, 410]);
  assert.ok(inNotch && Math.abs(inNotch.segment[0][1] - (bladeTop + notch(740))) <= 2);
  // Clic loin de la clé : pas de repère.
  assert.equal(snapMarker(seg, gray, [1500, 820]), null);
});

test('axes X,Y : X sur le dos de la lame vers la pointe, Y au tiers côté tête', async () => {
  const { keyFrame } = await import('../src/analysis/segmentation');
  const [w, h] = [1600, 900];
  const { rgb, bladeBottom } = keyPhoto(w, h);
  const f = keyFrame(segment(rgb, w, h))!;
  assert.ok(f, 'pas de repère');
  assert.ok(f.u[0] > 0.999, `X non orienté vers la pointe : ${f.u}`);
  assert.ok(f.n[1] < -0.999, `Y non orienté vers les entailles : ${f.n}`);
  assert.ok(Math.abs(f.origin[1] - bladeBottom) <= 3, `origine hors du dos de la lame : ${f.origin}`);
  assert.ok(Math.abs(f.lengthPx - 1100) <= 6, `longueur ${f.lengthPx}`);
  assert.ok(Math.abs(f.origin[0] - (300 + 1100 / 3)) <= 6, `origine ${f.origin}`);
});
