import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOf } from './helpers';
import { keyFrame, segment } from '../src/analysis/mesure/segmentation';
import { coteDents, geoFeatures, poidsGeo, profilCle, reperageGeometrique, rugositeBords, voteDentsHaut } from '../src/analysis/mesure/geometrie-cle';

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

test('côté des dents par la rugosité : dents en bas sur une photo agrandie et adoucie (upscale)', () => {
  const { rgb, w, h } = cleSynthetique('ronde');
  // Retournée (dents en bas) puis agrandie ×2 avec adoucissement (moyenne 3×3), comme un upscale.
  const W = w * 2, H = h * 2;
  const big = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const sy = h - 1 - Math.floor(y / 2), sx = Math.floor(x / 2);
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const yy = Math.min(h - 1, Math.max(0, sy + dy)), xx = Math.min(w - 1, Math.max(0, sx + dx));
          s += rgb[(yy * w + xx) * 3];
          n++;
        }
      const i = (y * W + x) * 3;
      big[i] = big[i + 1] = big[i + 2] = Math.round(s / n);
    }
  const seg = segment(maskOf(big, W, H), W, H);
  const f = keyFrame(seg)!;
  // Repère imposé avec Y vers le haut de l'image : les dents (en bas) sont du côté Y négatif.
  const pc = profilCle(seg, { ...f, u: [1, 0], n: [0, -1] })!;
  const r = rugositeBords(pc, 0.45 * pc.nb, 0.9 * pc.nb);
  assert.equal(coteDents(r), -1, JSON.stringify(r));
  assert.equal(coteDents({ haut: 3, bas: 3 }), 0);
});

test('dents vers le haut : cinq indices votent (clé droite, retournée, agrandie)', () => {
  for (const retournee of [false, true]) {
    const { rgb, w, h } = cleSynthetique('carree');
    const W = w * 2, H = h * 2;
    const big = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const sy = retournee ? h - 1 - Math.floor(y / 2) : Math.floor(y / 2), sx = Math.floor(x / 2);
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            s += rgb[((Math.min(h - 1, Math.max(0, sy + dy))) * w + Math.min(w - 1, Math.max(0, sx + dx))) * 3];
            n++;
          }
        const i = (y * W + x) * 3;
        big[i] = big[i + 1] = big[i + 2] = Math.round(s / n);
      }
    const seg = segment(maskOf(big, W, H), W, H);
    const f = keyFrame(seg)!;
    // Y imposé vers le haut de l'image : dents en haut (+1) si la clé est droite, en bas (−1) si elle est retournée.
    const v = voteDentsHaut(profilCle(seg, { ...f, u: [1, 0], n: [0, -1] })!)!;
    assert.equal(v.cote, retournee ? -1 : 1, JSON.stringify(v));
  }
});
