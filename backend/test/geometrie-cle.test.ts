import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOf } from './helpers';
import { keyFrame, segment } from '../src/analysis/mesure/segmentation';
import { geoFeatures, poidsGeo, profilCle, reperageGeometrique } from '../src/analysis/mesure/geometrie-cle';

/** Clé horizontale : tête ronde (x < 300), lame 300 → 1100 avec entailles en V, pointe en biseau. */
function cleSynthetique(tete: 'ronde' | 'carree') {
  const [w, h] = [1300, 600];
  const rgb = new Uint8Array(w * h * 3).fill(215);
  const notch = (x: number) => (x > 400 && x < 1000 ? Math.max(0, 22 - Math.abs(((x - 400) % 75) - 37) * 0.9) : 0);
  const biseau = (x: number) => (x > 1040 ? (x - 1040) * 1.3 : 0);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dansTete =
        tete === 'ronde' ? Math.hypot(x - 160, y - 300) < 140 : x >= 20 && x < 300 && y >= 160 && y < 440;
      const dansLame = x >= 280 && x < 1100 && y >= 270 + notch(x) + biseau(x) && y < 340;
      if (dansTete || dansLame) {
        const i = (y * w + x) * 3;
        rgb[i] = rgb[i + 1] = rgb[i + 2] = 80;
      }
    }
  return { rgb, w, h };
}

for (const tete of ['ronde', 'carree'] as const) {
  test(`repérage géométrique : tête ${tete}, butée, dents et pointe`, () => {
    const { rgb, w, h } = cleSynthetique(tete);
    const seg = segment(maskOf(rgb, w, h), w, h);
    const f = keyFrame(seg);
    assert.ok(f);
    const pc = profilCle(seg, f!);
    assert.ok(pc);
    const g = reperageGeometrique(pc!);
    assert.ok(g, 'éléments repérés');
    assert.ok(g!.tete, 'tête trouvée');
    assert.equal(g!.tete!.forme, tete === 'ronde' ? 'cercle' : 'rectangle');
    assert.ok(g!.butee, 'butée trouvée');
    assert.ok(g!.pointe, 'pointe trouvée');
    assert.ok(g!.dents.length >= 4, `dents trouvées : ${g!.dents.length}`);
    const feats = geoFeatures(g!, (p) => p[0], 800, [300, 300], [1100, 300]);
    assert.equal(feats.length, 8);
  });
}

test('poids de la géométrie : prudent sans apprentissage, appris sinon', () => {
  assert.equal(poidsGeo(0.9, 0.01, null), 0.3);
  assert.equal(poidsGeo(0.9, 0.2, null), 0);
  assert.equal(poidsGeo(0.2, 0.01, null), 0);
  assert.equal(poidsGeo(0.9, 0.2, 0.8), 0.8);
});
