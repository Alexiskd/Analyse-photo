import { test } from 'node:test';
import assert from 'node:assert/strict';
import { centreV, fusionnerCreux } from '../src/analysis/mesure/creux-fusion';

/** Lame haute de 100, un creux en V à 90° (flancs de pente ±1) centré en 50,37, fond arrondi, 30 de profondeur. */
const xs = Array.from({ length: 101 }, (_, i) => i);
const v = (c: number, bruit = 0) => xs.map((x, i) => Math.min(100, Math.max(70 + 0.15 * (x - c) ** 2 > 74 ? 70 + Math.abs(x - c) : 70 + 0.15 * (x - c) ** 2, 70 + Math.abs(x - c))) + bruit * Math.sin(i * 2.3));

test('creux : le V retrouve le centre au sous-pixel malgré le fond arrondi', () => {
  const r = centreV(xs, v(50.37), 15, 85)!;
  assert.ok(r, 'V ajusté');
  assert.ok(Math.abs(r.x - 50.37) < 0.1, `centre ${r.x}`);
});

test('creux : moyenne globale des filtres — centre, profondeur et confiance', () => {
  const f = fusionnerCreux(xs, [
    { nom: 'nuage', h: v(50.37, 0.2) },
    { nom: 'noir-blanc', h: v(50.6, 0.6) },
    { nom: 'gradient', h: v(50.3, 0.3) },
    { nom: 'mi-niveau', h: v(50.4, 0.2) },
  ], 15, 85, 100)!;
  assert.ok(Math.abs(f.x - 50.4) < 0.3, `centre ${f.x}`);
  assert.ok(Math.abs(f.profondeur - 30) < 1, `profondeur ${f.profondeur}`);
  assert.equal(f.estimations.length, 9, '4 filtres × (V, minimum) + moteur géométrique');
  assert.ok(f.geometrie && f.geometrie.ressemblance > 0.5, 'forme géométrique trouvée');
  assert.ok(f.confiance > 0.8, `confiance ${f.confiance}`);
  // Un filtre aberrant (centre décalé de 15 px) est écarté de la moyenne.
  const g = fusionnerCreux(xs, [{ nom: 'nuage', h: v(50.37) }, { nom: 'gradient', h: v(50.37) }, { nom: 'mi-niveau', h: v(50.37) }, { nom: 'noir-blanc', h: v(65) }], 15, 85, 100)!;
  assert.ok(Math.abs(g.x - 50.37) < 0.5, `centre ${g.x}`);
});

test('moteur géométrique : retrouve la forme, le centre et la pente par force brute', async () => {
  const { moteurGeometriqueV, formeCreux } = await import('../src/analysis/mesure/moteur-v');
  const x = Array.from({ length: 121 }, (_, i) => i * 0.5);
  // V à fond plat : centre 30,2, pente 1,5, fond plat de 6 px, fond à 70, lame à 100, léger bruit.
  const h = x.map((v, i) => Math.min(100, 70 + formeCreux('V-plat', Math.abs(v - 30.2), 1.5, 6)) + 0.2 * Math.sin(i * 1.7));
  const r = moteurGeometriqueV(x, h, 0, x.length - 1, 100)!;
  assert.ok(r, 'ajusté');
  assert.equal(r.forme, 'V-plat');
  assert.ok(Math.abs(r.x - 30.2) < 0.2, `centre ${r.x}`);
  assert.ok(Math.abs(r.pente - 1.5) / 1.5 < 0.15, `pente ${r.pente}`);
  assert.ok(Math.abs(r.fond - 70) < 0.6, `fond ${r.fond}`);
  assert.ok(r.ressemblance > 0.8 && r.essais > 1000, `ressemblance ${r.ressemblance}, essais ${r.essais}`);
});
