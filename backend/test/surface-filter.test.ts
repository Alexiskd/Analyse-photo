import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterSurface } from '../src/analysis/surface-filter';

test('filtre de surface : trous bouchés, anneau gardé, îlots retirés, contour dé-crénelé', () => {
  const [w, h] = [400, 200];
  const m = new Uint8Array(w * h);
  const set = (x0: number, y0: number, x1: number, y1: number, v: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = v;
  };
  set(50, 40, 350, 160, 1); // clé
  set(200, 80, 204, 84, 0); // reflet (petit trou)
  set(60, 60, 100, 140, 0); // trou d'anneau (grand)
  set(10, 10, 12, 12, 1); // poussière
  // Contour en escalier : dents d'un pixel sur le haut.
  for (let x = 120; x < 340; x += 3) m[39 * w + x] = 1;
  const r = filterSurface(m, w, h);
  assert.equal(m[82 * w + 202], 1, 'reflet bouché');
  assert.equal(m[100 * w + 80], 0, 'anneau gardé');
  assert.equal(m[11 * w + 11], 0, 'poussière retirée');
  assert.ok(r.holesFilled >= 1 && r.islandsRemoved >= 1);
  // Dents d'un pixel lissées : la ligne 39 n'a plus d'alternance 1/0.
  let flips = 0;
  for (let x = 121; x < 339; x++) if (m[39 * w + x] !== m[39 * w + x - 1]) flips++;
  assert.ok(flips <= 2, `${flips} marches restantes`);
  assert.equal(m[100 * w + 200], 1, 'corps de la clé intact');
});
