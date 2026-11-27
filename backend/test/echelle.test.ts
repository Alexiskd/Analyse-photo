import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bladeWidthPx, echelle } from '../src/analysis/mesure/echelle';

test('échelle : deux cotes cohérentes, écart signalé quand elles divergent', () => {
  const a = echelle({ libelle: 'AB12', longueurMm: 30, largeurMm: 8, facteur: 1 }, 600, 160)!;
  assert.ok(Math.abs(a.mmPerPx - 0.05) < 1e-9);
  assert.equal(a.ecartPct, 0);
  assert.ok(a.coherente);
  const b = echelle({ libelle: 'AB12', longueurMm: 30, largeurMm: 8, facteur: 1 }, 600, 140)!;
  assert.ok(b.ecartPct! > 10 && !b.coherente);
  const c = echelle({ libelle: 'AB12', longueurMm: 30, largeurMm: null, facteur: 1.02 }, 600, 140, 0)!;
  assert.ok(Math.abs(c.mmPerPx - 0.051) < 1e-9 && c.ecartPct === null);
});

test('largeur plat → dent mesurée sur la lame', () => {
  const w = 300, h = 100;
  const labels = new Int32Array(w * h);
  // Lame horizontale x 50 → 250, dos à y = 70, dents jusqu'à y = 40 (creux à y = 50 une colonne sur deux de 20 px).
  for (let y = 0; y < h; y++) for (let x = 50; x < 250; x++) { const top = Math.floor((x - 50) / 20) % 2 ? 50 : 40; if (y >= top && y < 70) labels[y * w + x] = 1; }
  const seg = { width: w, height: h, scale: 1, labels, components: [] } as never;
  const W = bladeWidthPx(seg, 1, [50, 70], [1, 0], [0, -1], 200);
  assert.ok(Math.abs(W - 30) <= 1.5, `largeur ${W}`);
});
