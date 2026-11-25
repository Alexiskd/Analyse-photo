import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment, workChannels, workGray } from '../src/analysis/segmentation';
import { eraseBackground } from '../src/analysis/bg-eraser';
import { textureCutFromSeeds, textureFeatures } from '../src/analysis/texture';
import { metalAlongLine, scaleFromEnds } from '../src/analysis/scale-ends';

const noise = (x: number, y: number) => {
  let v = (x * 374761393 + y * 668265263) | 0;
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return (((v ^ (v >>> 16)) >>> 0) / 4294967295) * 2 - 1;
};

/**
 * Clé et fond de MÊME luminosité et de même teinte : seule la texture les sépare.
 * Fond : grain isotrope (±35). Clé : stries d'usinage le long de la lame (cohérentes), peu de grain.
 * Tête x ∈ [250, 500), lame x ∈ [500, 1350), y ∈ [420, 500).
 */
function texturePhoto() {
  const [w, h] = [1600, 900];
  const inKey = (x: number, y: number) => (x >= 250 && x < 500 && y >= 330 && y < 590) || (x >= 500 && x < 1350 && y >= 420 && y < 500);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = inKey(x, y) ? 150 + 32 * Math.sin(y / 2.2) + 4 * noise(x, y) : 150 + 35 * noise(x, y);
    const i = (y * w + x) * 3;
    rgb[i] = rgb[i + 1] = rgb[i + 2] = Math.max(0, Math.min(255, Math.round(v)));
  }
  return { rgb, w, h, inKey };
}

test('texture : descripteurs — stries du métal cohérentes, grain du fond isotrope', () => {
  const { rgb, w, h } = texturePhoto();
  const { scale, gray } = workGray(rgb, w, h);
  const ch = workChannels(rgb, w, h, scale);
  const f = textureFeatures(ch, gray, () => [150, 150, 150]);
  const at = (x: number, y: number, k: number) => f.data[(Math.round(y * scale) * gray.width + Math.round(x * scale)) * f.dims + k];
  const coh = f.names.indexOf('cohérence');
  assert.ok(at(900, 460, coh) > 0.6, `cohérence métal ${at(900, 460, coh)}`);
  assert.ok(at(900, 750, coh) < 0.4, `cohérence fond ${at(900, 750, coh)}`);
});

test('échelle : appuis tête / pointe → accroche sur la séparation des textures (même luminosité)', () => {
  const { rgb, w, h } = texturePhoto();
  const seg = segment(rgb, w, h);
  const { scale, gray } = workGray(rgb, w, h);
  const ch = workChannels(rgb, w, h, scale);
  const er = eraseBackground(ch, gray);
  const head: [number, number] = [280, 460];
  const tip: [number, number] = [1320, 462];
  const metal = metalAlongLine((s) => textureCutFromSeeds(ch, gray, er.bgAt, s), gray.width, gray.height, scale, head, tip);
  assert.ok(metal, 'texture non séparée');
  const res = scaleFromEnds(seg, head, tip, metal);
  assert.ok(res);
  assert.deepEqual(res.snapped, [true, true]);
  assert.ok(Math.abs(res.lengthPx - 1100) < 12, `longueur ${res.lengthPx.toFixed(1)} (1100 attendu)`);
  // Extrémités mesurées le long de l'axe X (l'axe est collé au bas de la tête : la hauteur ne compte pas).
  const along = (p: [number, number], q: [number, number]) => (p[0] - q[0]) * res.u[0] + (p[1] - q[1]) * res.u[1];
  const dh = along(res.head, [250, 460]), dt = along(res.tip, [1350, 460]);
  assert.ok(Math.abs(dh) < 8 && Math.abs(dt) < 8, `tête ${dh.toFixed(1)}, pointe ${dt.toFixed(1)} (écart le long de X)`);
});
