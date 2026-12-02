import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agrandirLuminance } from '../src/analysis/detourage/superres';

test('super-résolution FSRCNN / ESPCN : graphes lus, sortie ×2, ×3, ×4, bord net préservé', () => {
  // Image 24 × 16 : bord vertical net (sombre | clair) au milieu.
  const [w, h] = [24, 16];
  const y = new Float32Array(w * h).map((_, i) => (i % w < 12 ? 0.2 : 0.8));
  for (const m of ['fsrcnn', 'espcn'] as const)
    for (const r of [2, 3, 4] as const) {
      const o = agrandirLuminance(m, y, w, h, r);
      assert.equal(o.length, w * h * r * r);
      const W = w * r, ligne = 8 * r;
      // Loin du bord : valeurs proches de l'entrée ; le bord reste entre les colonnes 12·r − r et 12·r + r.
      assert.ok(Math.abs(o[ligne * W + 2 * r] - 0.2) < 0.08 && Math.abs(o[ligne * W + W - 2 * r] - 0.8) < 0.08, `${m} ×${r} niveaux`);
      const mi = Array.from({ length: W }, (_, x) => o[ligne * W + x]).findIndex((v) => v > 0.5);
      assert.ok(Math.abs(mi - 12 * r) <= r, `${m} ×${r} bord en ${mi}`);
    }
});
