import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choisirReperage, plausibiliteCle, reperageCle, reperageOptions } from '../src/analysis/detourage/reperage';
import { OMBRE_OPTIONS } from '../src/analysis/detourage/ombre-cle';
import { segmentWork } from '../src/analysis/mesure/segmentation';

/** Bruit déterministe ([-1, 1]) par pixel. */
const noise = (x: number, y: number) => {
  let v = (x * 374761393 + y * 668265263) | 0;
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return (((v ^ (v >>> 16)) >>> 0) / 4294967295) * 2 - 1;
};

/** Fond beige, clé nickel horizontale (entailles en haut), ombre portée décalée de (8, 14) px si demandée. */
function scene(ombre: boolean) {
  const [w, h] = [1400, 900];
  const notch = (x: number) => (x > 640 && x < 1180 ? Math.max(0, 22 - Math.abs(((x - 640) % 90) - 45) * 0.9) : 0);
  const inKey = (x: number, y: number) => (x >= 300 && x < 600 && y >= 320 && y < 560) || (x >= 600 && x < 1200 && y >= 400 + notch(x) && y < 470);
  const inShadow = (x: number, y: number) => ombre && !inKey(x, y) && inKey(x - 8, y - 14);
  const rgb = new Uint8Array(w * h * 3);
  const bg = [205, 198, 186];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (inKey(x, y)) {
        const v = 150 + 55 * Math.sin(x / 7) * Math.cos(y / 11) + 6 * noise(x, y);
        rgb[i] = rgb[i + 1] = Math.round(v);
        rgb[i + 2] = Math.round(Math.min(255, v * 1.02));
        continue;
      }
      const k = inShadow(x, y) ? 0.72 : 1;
      for (let c = 0; c < 3; c++) rgb[i + c] = Math.round(Math.max(0, Math.min(255, bg[c] * k * (1 - 0.0001 * y) + 3 * noise(x + c, y))));
    }
  return { rgb, w, h, inKey, inShadow };
}

for (const ombre of [false, true]) {
  test(`repérage sans détourage : clé ${ombre ? 'avec ombre portée (ombre séparée)' : 'sans ombre'}, bord bas de la lame juste`, () => {
    const { rgb, w, h, inKey, inShadow } = scene(ombre);
    const r = reperageCle(rgb, w, h);
    const seg = segmentWork(r.mask, r.width, r.height, r.scale);
    assert.equal(seg.components.length, 1, `objets : ${seg.components.length}`);
    const at = (x: number, y: number) => seg.labels[Math.round(y * seg.scale) * seg.width + Math.round(x * seg.scale)] > 0;
    let ki = 0, kn = 0, si = 0, sn = 0;
    for (let y = 0; y < h; y += 2)
      for (let x = 0; x < w; x += 2) {
        if (inKey(x, y)) (kn++, at(x, y) && ki++);
        else if (inShadow(x, y)) (sn++, at(x, y) && si++);
      }
    assert.ok(ki / kn > 0.95, `clé repérée à ${((100 * ki) / kn).toFixed(1)} %`);
    if (ombre) assert.ok(si / sn < 0.2, `ombre gardée à ${((100 * si) / sn).toFixed(1)} %`);
    // Bord bas de la lame (y = 469) : pris sur le métal, pas sur l'ombre.
    let bas = -1;
    for (let y = 380; y < 540; y++) if (at(900, y)) bas = y;
    assert.ok(Math.abs(bas - 469) <= 3, `bord bas de la lame à ${bas}`);
  });
}

test('repérage : options apprises neutres = outil inchangé ; bornes du seuil et de l’ombre', () => {
  const neutre = reperageOptions(0, 0);
  assert.equal(neutre.seuilFacteur, 1);
  assert.deepEqual(neutre.ombre, OMBRE_OPTIONS);
  const fort = reperageOptions(5, 1);
  assert.ok(Math.abs(fort.seuilFacteur! - Math.exp(0.7)) < 1e-9);
  assert.equal(fort.ombre!.lum[1], 0.99);
  const { rgb, w, h } = scene(true);
  const a = reperageCle(rgb, w, h), b = reperageCle(rgb, w, h, neutre);
  assert.deepEqual(b.mask, a.mask);
  // Seuil des contours relevé : le seuil fort suit le facteur.
  const c = reperageCle(rgb, w, h, reperageOptions(0.3, 0));
  assert.ok(c.seuil >= a.seuil, `seuil ${a.seuil} → ${c.seuil}`);
});

test('repérage multi-méthodes : plausibilité d’une clé, repérage morcelé écarté, indicateur de confiance', () => {
  const [w, h] = [400, 240];
  const cle = (x: number, y: number) => (x >= 60 && x < 140 && y >= 80 && y < 160) || (x >= 140 && x < 340 && y >= 105 && y < 135);
  const entiere = new Uint8Array(w * h), morcelee = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      entiere[y * w + x] = cle(x, y) ? 1 : 0;
      // Contours ouverts : la clé coupée en tronçons par des bandes de « fond ».
      morcelee[y * w + x] = cle(x, y) && x % 40 >= 8 ? 1 : 0;
    }
  const pe = plausibiliteCle(entiere, w, h), pm = plausibiliteCle(morcelee, w, h);
  assert.ok(pe.score > 0.85, `clé entière plausible (${pe.score})`);
  assert.ok(pm.score < pe.score - 0.1, `repérage morcelé moins plausible (${pm.score} / ${pe.score})`);
  // Fond uni clair, clé grise : l'écart au fond retrouve la clé entière ; les contours morcelés sont écartés.
  const R = new Uint8Array(w * h), G = new Uint8Array(w * h), B = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) R[i] = G[i] = B[i] = entiere[i] ? 120 : 220;
  const c = choisirReperage(morcelee, R, G, B, w, h);
  assert.notEqual(c.methode, 'contours');
  assert.equal(c.candidats.length, 3);
  assert.ok(c.confiance > 0.85, `confiance ${c.confiance}`);
  // Contours déjà entiers : gardés (par défaut).
  assert.equal(choisirReperage(entiere, R, G, B, w, h).methode, 'contours');
});
