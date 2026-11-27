import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bottomAlign, displayPlacement } from '../src/analysis/mesure/bottom-align';

/** Lame inclinée de `deg` (dos rectiligne, dents en créneaux), segmentation synthétique à l'échelle 1. */
function blade(deg: number, w = 400, h = 300) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const labels = new Int32Array(w * h);
  const o: [number, number] = [60, 200];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - o[0], dy = y + 0.5 - o[1];
      const xu = dx * c + dy * s; // le long de la lame
      const yn = -(-dx * s + dy * c); // vers les dents (vers le haut de la photo)
      const teeth = 30 + (Math.floor(xu / 25) % 2 ? -8 : 0);
      if (xu >= 0 && xu <= 280 && yn >= 0 && yn <= teeth) labels[y * w + x] = 1;
    }
  const u: [number, number] = [c, s];
  const n: [number, number] = [s, -c];
  // Axe X du repère volontairement faux de 3° : l'ajustement doit retrouver la vraie pente.
  const e = (3 * Math.PI) / 180;
  const uf: [number, number] = [u[0] * Math.cos(e) - u[1] * Math.sin(e), u[0] * Math.sin(e) + u[1] * Math.cos(e)];
  const nf: [number, number] = [uf[1], -uf[0]];
  const seg = { width: w, height: h, scale: 1, labels, components: [] } as never;
  const frame = { origin: o, u: uf, n: nf, xMin: 0, xMax: 280, yMin: 0, yMax: 30, lengthPx: 280, componentId: 1 } as never;
  return { seg, frame, u, n };
}

test('dos de la lame : direction retrouvée malgré un axe faux de 3°', () => {
  const { seg, frame, u } = blade(7);
  const r = bottomAlign(seg, frame);
  assert.ok(r);
  const ang = (Math.acos(Math.min(1, r!.u[0] * u[0] + r!.u[1] * u[1])) * 180) / Math.PI;
  assert.ok(ang < 0.6, `écart ${ang}°`);
});

test('affichage : pointe à droite, dents en haut', () => {
  for (const deg of [0, 37, 120, 200, 300]) {
    const { u, n } = blade(deg);
    for (const sign of [1, -1]) {
      const nn: [number, number] = [n[0] * sign, n[1] * sign];
      const { angle, flip } = displayPlacement(u, nn);
      const m = (v: [number, number]): [number, number] => (flip ? [-v[0], v[1]] : v);
      const r = (v: [number, number]): [number, number] => [Math.cos(angle) * v[0] - Math.sin(angle) * v[1], Math.sin(angle) * v[0] + Math.cos(angle) * v[1]];
      const su = r(m(u)), sn = r(m(nn));
      assert.ok(su[0] > 0.999, 'pointe à droite');
      assert.ok(sn[1] < -0.999, 'dents en haut');
    }
  }
});
