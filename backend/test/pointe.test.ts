import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refineTip, tipShape } from '../src/analysis/mesure/pointe';

test('forme du bout : pointue vs coupée droite', () => {
  const nb = 200;
  const mk = (pointed: boolean) => {
    const hi = new Float64Array(nb), lo = new Float64Array(nb);
    for (let k = 0; k < nb; k++) {
      const taper = pointed && k > 170 ? (nb - k) / 30 : 1;
      hi[k] = 20 * taper;
      lo[k] = -20 * taper;
    }
    return tipShape(hi, lo, nb);
  };
  const p = mk(true), c = mk(false);
  assert.ok(p[1] < 0.2, `bout pointu ${p[1]}`);
  assert.ok(c[1] > 0.9, `bout coupé ${c[1]}`);
  assert.ok(p[3] > c[3], 'longueur effilée');
});

test('affinage du bout : bord retrouvé au quart de pixel', () => {
  const w = 100, h = 40, edge = 60.5;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = x < edge ? 40 : 220;
  const r = refineTip({ data, width: w, height: h }, [57, 20], [1, 0], 6, 6);
  assert.ok(Math.abs(r.point[0] - edge) <= 0.75, `bord ${r.point[0]}`);
  assert.ok(r.gradient > 100);
});
