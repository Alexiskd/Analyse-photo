import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment } from '../src/analysis/segmentation';

const noise = (x: number, y: number) => {
  let v = (x * 374761393 + y * 668265263) | 0;
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return (((v ^ (v >>> 16)) >>> 0) / 4294967295) * 2 - 1;
};

/** Ébauche laiton sur papier, ombre DOUCE (pénombre large) décalée de (10, 16) px : cas des captures. */
function brass() {
  const [w, h] = [1600, 1000];
  const inKey = (x: number, y: number) =>
    ((x - 380) ** 2 + (y - 480) ** 2 < 150 ** 2 && (x - 330) ** 2 + (y - 470) ** 2 > 40 ** 2) || (x >= 500 && x < 1250 && y >= 440 && y < 520);
  const sh = (x: number, y: number) => {
    let c = 0, n = 0;
    for (let dy = -9; dy <= 9; dy += 3) for (let dx = -9; dx <= 9; dx += 3) { n++; if (inKey(x - 10 + dx, y - 16 + dy)) c++; }
    return c / n;
  };
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    let c: number[];
    if (inKey(x, y)) { const v = 175 + 40 * Math.sin(x / 6 + y / 40) + 12 * noise(x, y); c = [v * 1.08, v * 0.9, v * 0.5]; }
    else { const k = 1 - 0.38 * sh(x, y); const v = 225 - (x + y) * 0.01; c = [v * k, v * k, (v - 4) * k]; }
    for (let k = 0; k < 3; k++) rgb[i + k] = Math.round(Math.max(0, Math.min(255, c[k])));
  }
  return { rgb, w, h, inKey };
}

test('ombre douce sous une ébauche laiton : retirée, le bas de la lame reste à sa place', () => {
  const { rgb, w, h, inKey } = brass();
  const seg = segment(rgb, w, h);
  const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
  let fp = 0, fn = 0, key = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const k = inKey(x, y), m = at(x, y);
    if (k) key++;
    if (m && !k) fp++;
    if (!m && k) fn++;
  }
  let bottom = 0;
  for (let y = 440; y < 600; y++) if (at(900, y)) bottom = y;
  assert.ok(Math.abs(bottom - 519) <= 4, `bas de la lame en ${bottom} (519 attendu) : ombre gardée`);
  assert.ok(fp / key < 0.08, `débord ${(100 * fp / key).toFixed(1)} %`);
  assert.ok(fn / key < 0.01, `clé perdue ${(100 * fn / key).toFixed(1)} %`);
  assert.equal(seg.shadow?.removed, true);
});
