import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterSurface } from '../src/analysis/detourage/surface-filter';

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

test('bord du détourage affiné au mi-niveau : débordement de 2 px corrigé, reflet rogné rendu', async () => {
  const { refineMaskEdges } = await import('../src/analysis/detourage/surface-filter');
  const [w, h] = [300, 160];
  const g = new Uint8Array(w * h).fill(210);
  for (let y = 40; y < 120; y++) for (let x = 50; x < 250; x++) g[y * w + x] = 90; // clé
  // Masque de la gomme : déborde de 2 px en haut (halo), rogne 2 px en bas (reflet).
  const m = new Uint8Array(w * h);
  for (let y = 38; y < 118; y++) for (let x = 50; x < 250; x++) m[y * w + x] = 1;
  const changed = refineMaskEdges(m, { data: g, width: w, height: h }, w, h);
  assert.ok(changed > 0);
  for (const x of [80, 150, 220]) {
    assert.equal(m[39 * w + x], 0, `halo retiré en x=${x}`);
    assert.equal(m[40 * w + x], 1, `haut de la clé gardé en x=${x}`);
    assert.equal(m[119 * w + x], 1, `bas de la clé rendu en x=${x}`);
    assert.equal(m[120 * w + x], 0, `fond sous la clé en x=${x}`);
  }
});
