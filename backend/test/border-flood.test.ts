import { test } from 'node:test';
import assert from 'node:assert/strict';
import { borderFloodMask, cohesion } from '../src/analysis/detourage/border-flood';
import { refineEdgeBehind } from '../src/analysis/mesure/segmentation';

/** Clé grise (140) à tête claire (225) et anneau blanc, sur fond blanc (250), sans ombre (photo de catalogue). */
function catalogue() {
  const [w, h] = [300, 200];
  const g = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const r = Math.hypot(x - 70, y - 100);
      let v = 250;
      if (r < 45) v = r < 12 ? 250 : r > 42 ? 120 : 225;
      if (x >= 110 && x < 270 && y >= 88 && y < 112) v = 140;
      g[y * w + x] = v;
    }
  return { gray: { data: g, width: w, height: h }, ch: [g, g, g] as [Uint8Array, Uint8Array, Uint8Array] };
}

test('fond uni clair : clé d’une seule pièce, anneau rendu au fond', () => {
  const { gray, ch } = catalogue();
  const { mask, report } = borderFloodMask(ch, gray);
  assert.equal(report.applicable, true);
  assert.ok(mask);
  assert.equal(cohesion(mask, 300, 200).share, 1);
  assert.equal(mask[100 * 300 + 70], 0, 'anneau');
  assert.equal(mask[100 * 300 + 50], 1, 'tête claire');
  assert.equal(mask[100 * 300 + 200], 1, 'lame');
  assert.equal(mask[10 * 300 + 10], 0, 'fond');
});

test('fond uni clair : fond foncé ou varié → non applicable', () => {
  const g = new Uint8Array(100 * 100).map((_, i) => (i * 37) % 255);
  assert.equal(borderFloodMask([g, g, g], { data: g, width: 100, height: 100 }).report.applicable, false);
});

test('bord du repère : un flanc de métal clair sur fond blanc n’est pas une ombre à traverser', () => {
  // Profil le long de −y : fond blanc (250) au-dessus de y = 50, flanc clair (245) de 50 à 62, rainure sombre (120) dessous.
  const [w, h] = [20, 100];
  const g = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = y < 50 ? 250 : y < 62 ? 245 : 120;
  const p = refineEdgeBehind({ data: g, width: w, height: h }, [10, 50], 0, -1, 4, 20);
  assert.ok(Math.abs(p[1] - 50) <= 2.5, `bord en y = ${p[1]} (attendu ≈ 50, pas la rainure en 62)`);
});
