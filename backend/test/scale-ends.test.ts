import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOf } from './helpers';
import { segment } from '../src/analysis/mesure/segmentation';
import { scaleFromEnds } from '../src/analysis/mesure/scale-ends';

/**
 * Clé synthétique tournée de `deg` autour de (cx, cy). Repère clé : tête x ∈ [0, 320), lame jusqu'à
 * x = 1120 ; dos (bas) de la lame à y = 100, entailles en haut (y décroissants).
 */
/** headDrop : la tête descend sous le dos de la lame de headDrop px (bas de la tête plus bas que la lame). */
function rotatedKey(deg: number, headDrop = 0) {
  const [w, h] = [1600, 1200];
  const [cx, cy] = [800, 600];
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  // Coin tête/bas de la clé placé à (240, 400) dans le repère clé centré.
  const toKey = (x: number, y: number): [number, number] => {
    const X = x - cx, Y = y - cy;
    return [X * c + Y * s + 560, -X * s + Y * c + 50];
  };
  const toImg = (kx: number, ky: number): [number, number] => {
    const X = kx - 560, Y = ky - 50;
    return [X * c - Y * s + cx, X * s + Y * c + cy];
  };
  const notch = (kx: number) => (kx > 420 && kx < 1060 ? Math.max(0, 18 - Math.abs(((kx - 420) % 80) - 40) * 0.9) : 0);
  const inKey = (kx: number, ky: number) =>
    (kx >= 0 && kx < 320 && ky >= -180 && ky < 100 + headDrop) || (kx >= 320 && kx < 1120 && ky >= 0 + notch(kx) && ky < 100);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [kx, ky] = toKey(x, y);
      const v = inKey(kx, ky) ? 92 + 25 * Math.sin(kx / 11) : 205 - (x + y) * 0.02;
      const i = (y * w + x) * 3;
      rgb[i] = rgb[i + 1] = rgb[i + 2] = Math.round(v);
    }
  }
  return { rgb, w, h, toImg };
}

test('échelle tête → pointe : accrochée aux extrémités, alignée, collée au bord bas (clé à 30°)', () => {
  const { rgb, w, h, toImg } = rotatedKey(30);
  const seg = segment(maskOf(rgb, w, h), w, h);
  // Appuis approximatifs : 25 px à l'intérieur de chaque extrémité.
  const head = toImg(25, 50);
  const tip = toImg(1095, 50);
  const res = scaleFromEnds(seg, head, tip);
  assert.ok(res);
  assert.deepEqual(res.snapped, [true, true]);
  // Longueur tête → pointe (1120 px), à la direction près des appuis.
  assert.ok(Math.abs(res.lengthPx - 1120) < 8, `longueur ${res.lengthPx}`);
  // L'axe suit la direction tête → pointe choisie (±0,5° près de celle des appuis).
  const ang = (Math.atan2(res.u[1], res.u[0]) * 180) / Math.PI;
  const tapAng = (Math.atan2(tip[1] - head[1], tip[0] - head[0]) * 180) / Math.PI;
  assert.ok(Math.abs(ang - tapAng) < 0.5, `angle ${ang} / ${tapAng}`);
  // Normale vers les entailles (le haut de la clé dans son repère).
  const up = [Math.sin(Math.PI / 6), -Math.cos(Math.PI / 6)];
  assert.ok(res.n[0] * up[0] + res.n[1] * up[1] > 0.99, 'Y orienté vers les entailles');
  // Origine sur le bord de la clé (≤ 2 px de la silhouette côté bas).
  const pxIn = (p: [number, number]) => seg.labels[Math.round(p[1] * seg.scale) * seg.width + Math.round(p[0] * seg.scale)] > 0;
  const inward = (d: number): [number, number] => [res.origin[0] + d * res.n[0] + 40 * res.u[0], res.origin[1] + d * res.n[1] + 40 * res.u[1]];
  assert.ok(!pxIn(inward(-4)), 'sous le bord : fond');
  assert.ok(pxIn(inward(6)), 'au-dessus du bord : clé');
});

test('échelle tête → pointe : appuis hors de la clé → points saisis conservés', () => {
  const { rgb, w, h } = rotatedKey(0);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const res = scaleFromEnds(seg, [20, 20], [400, 20]);
  assert.ok(res);
  assert.deepEqual(res.snapped, [false, false]);
  assert.ok(Math.abs(res.lengthPx - 380) < 1);
});

test('échelle cran de butée → pointe : accrochée à l’épaulement (longueur de lame)', () => {
  const { rgb, w, h, toImg } = rotatedKey(30);
  const seg = segment(maskOf(rgb, w, h), w, h);
  // Appui près du cran de butée (épaulement en x = 320 du repère clé), un peu à côté.
  const res = scaleFromEnds(seg, toImg(335, 50), toImg(1095, 50), null, 'butee');
  assert.ok(res);
  assert.deepEqual(res.snapped, [true, true]);
  assert.ok(Math.abs(res.lengthPx - 800) < 8, `longueur de lame ${res.lengthPx.toFixed(1)} (800 attendu)`);
});

test('axes X,Y : axe X parallèle au bas de la clé même si les appuis sont de travers', () => {
  const { rgb, w, h, toImg } = rotatedKey(30);
  const seg = segment(maskOf(rgb, w, h), w, h);
  // Appuis de travers : cran près du bas, pointe près du haut (≈ 4° d'écart avec la lame).
  const res = scaleFromEnds(seg, toImg(335, 85), toImg(1095, 30), null, 'butee');
  assert.ok(res);
  // Direction de la lame dans l'image : 30°.
  const ang = (Math.atan2(res.u[1], res.u[0]) * 180) / Math.PI;
  assert.ok(Math.abs(ang - 30) < 0.3, `angle de X ${ang.toFixed(2)}° (30° attendu, parallèle au bas de la clé)`);
  // Origine et pointe sur le bord bas (y = 100 du repère clé) : même distance au bord.
  const toKeyY = (p: [number, number]) => { const X = p[0] - 800, Y = p[1] - 600, a = Math.PI / 6; return -X * Math.sin(a) + Y * Math.cos(a) + 50; };
  assert.ok(Math.abs(toKeyY(res.origin) - 100) < 2.5, `origine à y=${toKeyY(res.origin).toFixed(1)} (bord bas y=100)`);
  assert.ok(Math.abs(toKeyY(res.tip) - 100) < 2.5, `pointe à y=${toKeyY(res.tip).toFixed(1)} (bord bas y=100)`);
  assert.ok(Math.abs(res.lengthPx - 800) < 10, `longueur ${res.lengthPx.toFixed(1)}`);
});

test('axes X,Y : axe X collé au bas de la TÊTE (tête plus basse que la lame), parallèle à la lame', () => {
  const { rgb, w, h, toImg } = rotatedKey(30, 30);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const res = scaleFromEnds(seg, toImg(335, 50), toImg(1095, 50), null, 'butee');
  assert.ok(res);
  const ang = (Math.atan2(res.u[1], res.u[0]) * 180) / Math.PI;
  assert.ok(Math.abs(ang - 30) < 0.3, `angle de X ${ang.toFixed(2)}° (30° attendu)`);
  const toKeyY = (p: [number, number]) => { const X = p[0] - 800, Y = p[1] - 600, a = Math.PI / 6; return -X * Math.sin(a) + Y * Math.cos(a) + 50; };
  assert.ok(Math.abs(toKeyY(res.origin) - 130) < 2.5, `origine à y=${toKeyY(res.origin).toFixed(1)} (bas de la tête y=130)`);
  assert.ok(Math.abs(toKeyY(res.tip) - 130) < 2.5, `pointe sur l'axe à y=${toKeyY(res.tip).toFixed(1)} (130)`);
  assert.ok(Math.abs(res.lengthPx - 800) < 10, `longueur ${res.lengthPx.toFixed(1)}`);
});
