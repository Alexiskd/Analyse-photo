import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOf } from './helpers';
import { segment } from '../src/analysis/mesure/segmentation';
import { rgbToGray } from '../src/analysis/mesure/vision';
import { denseProfile } from '../src/analysis/mesure/dense-profile';

/**
 * Clé horizontale : tête x ∈ [300, 620), lame x ∈ [620, 1420) entre y = 380 (haut) et y = 480 (dos), cinq creux en V
 * de profondeurs connues sur le haut. Axe X sur le dos (y = 480), cran de butée en x = 620, pointe en x = 1420.
 */
function keyPhoto(depths: number[]) {
  const [w, h] = [1600, 900];
  const centers = depths.map((_, i) => 760 + i * 120);
  const cut = (x: number) => Math.max(0, ...centers.map((c, i) => depths[i] - Math.abs(x - c) * 0.9));
  const inKey = (x: number, y: number) => (x >= 300 && x < 620 && y >= 300 && y < 480) || (x >= 620 && x < 1420 && y >= 380 + cut(x) && y < 480);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = inKey(x, y) ? 90 + 25 * Math.sin(x / 11) : 205;
    rgb.fill(Math.round(v), (y * w + x) * 3, (y * w + x) * 3 + 3);
  }
  return { rgb, w, h, centers };
}

test('profil dense : un repère par pixel du cran à la pointe, creux et profondeurs', () => {
  const depths = [10, 20, 15, 25, 12];
  const { rgb, w, h, centers } = keyPhoto(depths);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800, mmPerPx: 0.02 });
  assert.ok(res);
  assert.ok(res.lines.length >= 790, `${res.lines.length} repères`);
  // Hauteur nominale de lame : 100 px = 2 mm.
  assert.ok(Math.abs(res.stats.nominal - 2) < 0.06, `nominale ${res.stats.nominal}`);
  assert.equal(res.stats.count, 5, res.message);
  res.creux.forEach((c, k) => {
    assert.ok(Math.abs(c.xBottomPx + 620 - centers[k]) < 4, `creux ${k + 1} en x=${c.xBottomPx + 620} (${centers[k]})`);
    assert.ok(Math.abs(c.depthPx - depths[k]) < 2.5, `creux ${k + 1} : ${c.depthPx} px (${depths[k]})`);
  });
  // Statistiques en mm : profondeur moyenne 16,4 px = 0,328 mm ; espacement 120 px = 2,4 mm.
  assert.ok(Math.abs(res.stats.depthMean - 0.328) < 0.04, `moyenne ${res.stats.depthMean}`);
  assert.ok(Math.abs(res.stats.spacingMean - 2.4) < 0.05, `espacement ${res.stats.spacingMean}`);
  assert.equal(res.stats.unit, 'mm');
  assert.ok(res.stats.removedPercent > 0);
});

test('profil dense : lame non taillée → aucun creux', () => {
  const { rgb, w, h } = keyPhoto([]);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800, stepPx: 4 });
  assert.ok(res);
  assert.equal(res.stats.count, 0);
  assert.equal(res.stats.unit, 'px');
  assert.ok(res.lines.length >= 199);
});

test('profil dense : repères perpendiculaires à la clé (clé inclinée, n imprécis)', () => {
  const { rgb, w, h } = keyPhoto([15, 15, 15, 15, 15]);
  const seg = segment(maskOf(rgb, w, h), w, h);
  // n légèrement de travers : les repères restent perpendiculaires à X.
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 480], u: [1, 0], n: [0.05, -1], lengthPx: 800, stepPx: 10 });
  assert.ok(res);
  for (const l of res.lines) assert.ok(Math.abs(l.top[0] - l.base[0]) < 0.6, `repère x=${l.x} de travers`);
});

test('profil dense : repères arrêtés au découpage de la clé, pas à l’axe X', () => {
  const { rgb, w, h } = keyPhoto([15, 20, 10, 25, 12]);
  const seg = segment(maskOf(rgb, w, h), w, h);
  // Axe X 40 px sous la clé (dos en y = 480).
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 520], u: [1, 0], n: [0, -1], lengthPx: 800, stepPx: 5 });
  assert.ok(res);
  for (const l of res.lines.filter((l) => l.x > 20 && l.x < 700)) {
    assert.ok(Math.abs(l.base[1] - 480) < 1.5, `pied du repère x=${l.x} en y=${l.base[1]} (480 attendu)`);
  }
  // Les profondeurs restent justes (hauteurs mesurées depuis l'axe X).
  assert.equal(res.stats.count, 5);
});

test('profil dense : ombre gardée sous la lame traversée, pied du repère au vrai bord (rainure ignorée)', () => {
  const { rgb, w, h } = keyPhoto([15, 20, 10, 25, 12]);
  for (let y = 480; y < 505; y++) for (let x = 640; x < 1400; x++) rgb.fill(145, (y * w + x) * 3, (y * w + x) * 3 + 3); // ombre lisse (plus claire que le métal, plus sombre que le fond)
  for (let y = 440; y < 446; y++) for (let x = 620; x < 1400; x++) rgb.fill(55, (y * w + x) * 3, (y * w + x) * 3 + 3); // rainure
  const seg = segment(maskOf(rgb, w, h, 160), w, h); // découpage qui garde l'ombre
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 520], u: [1, 0], n: [0, -1], lengthPx: 800, stepPx: 5 });
  assert.ok(res);
  const mid = res.lines.filter((l) => l.x > 60 && l.x < 700);
  const off = mid.filter((l) => Math.abs(l.base[1] - 480) > 2);
  assert.ok(off.length <= mid.length * 0.05, `${off.length}/${mid.length} pieds hors du vrai bord (ex. y=${off[0]?.base[1]})`);
});

test('creux qui se touchent (sans palier entre eux) : deux creux, pas un', () => {
  // Deux coupes en V espacées de 60 px, profondeurs 25 et 20 : la bosse entre elles ne remonte pas à la nominale.
  const [w, h] = [1600, 900];
  const cut = (x: number) => Math.max(0, 25 - Math.abs(x - 800) * 0.75, 20 - Math.abs(x - 860) * 0.75, 15 - Math.abs(x - 1100) * 0.9);
  const inKey = (x: number, y: number) => (x >= 300 && x < 620 && y >= 300 && y < 480) || (x >= 620 && x < 1420 && y >= 380 + cut(x) && y < 480);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgb.fill(inKey(x, y) ? 90 : 205, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800 });
  assert.ok(res);
  assert.equal(res.stats.count, 3, res.creux.map((c) => `${c.xBottomPx + 620}:${c.depthPx}`).join(' '));
  assert.ok(Math.abs(res.creux[0].xBottomPx + 620 - 800) < 4 && Math.abs(res.creux[1].xBottomPx + 620 - 860) < 4);
});

test('contour granuleux sans taille : aucun faux creux, repères lissés', () => {
  const [w, h] = [1600, 900];
  // Haut de lame irrégulier (± 2 px, pseudo-aléatoire) mais aucune coupe.
  const jit = (x: number) => Math.round(2 * Math.sin(x * 1.7) * Math.cos(x * 0.31));
  const inKey = (x: number, y: number) => (x >= 300 && x < 620 && y >= 300 && y < 480) || (x >= 620 && x < 1420 && y >= 380 + jit(x) && y < 480);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgb.fill(inKey(x, y) ? 90 : 205, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800 });
  assert.ok(res);
  assert.equal(res.stats.count, 0, res.message);
  // Repères lissés : d'un repère au suivant, le haut ne saute pas de plus de 1,5 px.
  const mid = res.lines.slice(20, -80);
  let jumps = 0;
  for (let i = 1; i < mid.length; i++) if (Math.abs(mid[i].heightPx - mid[i - 1].heightPx) > 1.5) jumps++;
  assert.ok(jumps <= 2, `${jumps} sauts`);
});

test('lot 9 : fond des creux au sous-pixel et pied ramené sur le dos', () => {
  const depths = [18, 22];
  const { rgb, w, h, centers } = keyPhoto(depths);
  // Ombre de 8 px sous le dos de la lame (y 480 → 488), légèrement plus sombre que le fond.
  for (let y = 480; y < 488; y++) for (let x = 640; x < 1400; x++) rgb.fill(150, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const seg = segment(maskOf(rgb, w, h, 160), w, h);
  const gray = rgbToGray(rgb, w, h);
  const res = denseProfile(seg, gray, { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800, dosT: 0 });
  assert.ok(res);
  // Pieds sur la lame : pas sous la droite du dos (y ≤ 480,5).
  const blade = res.lines.filter((l) => l.x > 60 && l.x < 740);
  assert.ok(blade.every((l) => l.base[1] <= 481), 'pied ramené sur le dos');
  res.creux.forEach((c, k) => assert.ok(Math.abs(c.xBottomPx + 620 - centers[k]) < 3, `creux ${k + 1} en ${c.xBottomPx + 620}`));
});

test('lot 11 : pied du repère sur le dos, hauteur depuis le côté plat, décalage appris', () => {
  const depths = [20, 25];
  const { rgb, w, h, centers } = keyPhoto(depths);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const gray = rgbToGray(rgb, w, h);
  const res = denseProfile(seg, gray, { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800, dosT: 0, mmPerPx: 0.02 });
  assert.ok(res && res.creux.length === 2);
  res.creux.forEach((c, k) => {
    assert.ok(Math.abs(c.pied![1] - 480) < 0.5, 'pied sur le dos');
    assert.ok(Math.abs(c.pied![0] - c.bottom[0]) < 0.5, 'à l’aplomb du fond');
    // Lame de 100 px, creux de profondeur d → hauteur depuis le dos ≈ 100 − d.
    assert.ok(Math.abs(c.hauteurDosPx! - (100 - depths[k])) < 3, `hauteur ${c.hauteurDosPx}`);
    assert.ok(c.hauteurDosMm !== null);
  });
  const moved = denseProfile(seg, gray, { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800, dosT: 0, positionShift: () => 0.2 });
  assert.ok(moved!.creux[0].xBottomPx + 620 > centers[0], 'fond glissé vers la pointe');
});

/** Clé à double profil : lame y ∈ [380, 480), creux en V sur le haut ET sur le bas. Axe X sous la lame (y = 500). */
function doublePhoto(top: number[], low: number[]) {
  const [w, h] = [1600, 900];
  const cTop = top.map((_, i) => 760 + i * 120), cLow = low.map((_, i) => 820 + i * 120);
  const cut = (x: number, cs: number[], ds: number[]) => Math.max(0, ...cs.map((c, i) => ds[i] - Math.abs(x - c) * 0.9));
  const inKey = (x: number, y: number) =>
    (x >= 300 && x < 620 && y >= 300 && y < 560) || (x >= 620 && x < 1420 && y >= 380 + cut(x, cTop, top) && y < 480 - cut(x, cLow, low));
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = inKey(x, y) ? 90 + 25 * Math.sin(x / 11) : 205;
    rgb.fill(Math.round(v), (y * w + x) * 3, (y * w + x) * 3 + 3);
  }
  return { rgb, w, h };
}

test('profil dense : clé à double profil → deux bords à dent, profondeur jusqu’à la dent la plus haute du bord opposé', () => {
  const top = [10, 20, 15, 25, 12], low = [14, 22, 18, 9];
  const { rgb, w, h } = doublePhoto(top, low);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 500], u: [1, 0], n: [0, -1], lengthPx: 800 });
  assert.ok(res);
  assert.equal(res.doubleProfil, true, res.message);
  assert.deepEqual(res.bords, ['Côté haut lame', 'Côté bas lame']);
  const haut = res.creux.filter((c) => c.profil === 'haut'), bas = res.creux.filter((c) => c.profil === 'bas');
  assert.equal(haut.length, 5, res.message);
  assert.equal(bas.length, 4, res.message);
  // Lame de 100 px : creux du haut de profondeur d → 100 − d jusqu'à la dent la plus haute du bas (y = 480), et inversement.
  haut.forEach((c, k) => assert.ok(Math.abs(c.hauteurDosPx! - (100 - top[k])) < 3, `haut ${k + 1} : ${c.hauteurDosPx} (${100 - top[k]})`));
  bas.forEach((c, k) => assert.ok(Math.abs(c.hauteurDosPx! - (100 - low[k])) < 3, `bas ${k + 1} : ${c.hauteurDosPx} (${100 - low[k]})`));
});

test('profil dense : clé simple → côté dent / côté plat', () => {
  const { rgb, w, h } = keyPhoto([10, 20, 15, 25, 12]);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800, stepPx: 2 });
  assert.ok(res);
  assert.equal(res.doubleProfil, false);
  assert.deepEqual(res.bords, ['Côté haut lame', 'Côté bas lame']);
  assert.ok(res.creux.every((c) => c.profil === 'haut'));
});

test('outil double profil : caractéristiques du bas, règle et perceptron', async () => {
  const { doubleFeatures, doubleRule, DOUBLE_FEATURES } = await import('../src/analysis/mesure/double-profil');
  const haut = [1, 2, 3, 4, 5].map((k) => ({ xBottomPx: k * 120, depthPx: 15, score: 0.8 }));
  const bas = [1, 2, 3, 4].map((k) => ({ xBottomPx: 60 + k * 120, depthPx: 18, score: 0.7 }));
  const f = doubleFeatures(haut, bas, 100, 800);
  assert.equal(f.length, DOUBLE_FEATURES.length);
  assert.ok(doubleRule(f) >= 0.7, `double : ${doubleRule(f)}`);
  assert.ok(doubleRule(doubleFeatures(haut, [], 100, 800)) < 0.1);
  // Perceptron appris « non » : la décision suit la moyenne règle / perceptron.
  const { rgb, w, h } = doublePhoto([10, 20, 15, 25, 12], [14, 22, 18, 9]);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 500], u: [1, 0], n: [0, -1], lengthPx: 800, stepPx: 2, doubleScorer: () => 0 });
  assert.ok(res);
  assert.equal(res.doubleSource, 'perceptron');
  assert.equal(res.doubleFeatures?.length, DOUBLE_FEATURES.length);
  assert.equal(res.doubleProfil, (res.doubleProba ?? 0) >= 0.5);
});

test('nombre de profils : 1 (haut) ou 2 (haut et bas), repères calculés d’après lui', () => {
  const simple = keyPhoto([10, 20, 15, 25, 12]);
  const s1 = denseProfile(segment(maskOf(simple.rgb, simple.w, simple.h), simple.w, simple.h), rgbToGray(simple.rgb, simple.w, simple.h), { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800, stepPx: 2 });
  assert.ok(s1);
  assert.equal(s1.nbProfils, 1);
  assert.deepEqual(s1.profils, ['haut']);
  assert.ok(s1.creux.every((c) => c.profil === 'haut'));
  assert.match(s1.message, /^1 profil/);
  const dbl = doublePhoto([10, 20, 15, 25, 12], [14, 22, 18, 9]);
  const s2 = denseProfile(segment(maskOf(dbl.rgb, dbl.w, dbl.h), dbl.w, dbl.h), rgbToGray(dbl.rgb, dbl.w, dbl.h), { origin: [620, 500], u: [1, 0], n: [0, -1], lengthPx: 800, stepPx: 2, dosT: 20 });
  assert.ok(s2);
  assert.equal(s2.nbProfils, 2);
  assert.deepEqual(s2.profils, ['haut', 'bas']);
  // 2 profils : le pied des repères suit le contour du bas (creux du bas à x = 820 → bord remonté de ~14 px), pas la droite du dos.
  const at = (x: number) => s2.lines.reduce((b, l) => (Math.abs(l.x + 620 - x) < Math.abs(b.x + 620 - x) ? l : b));
  assert.ok(at(820).base[1] < at(790).base[1] - 8, `pied ${at(820).base[1]} / ${at(790).base[1]}`);
  assert.match(s2.message, /^2 profils/);
});

test('outil dents : une dent entre chaque paire de creux et à chaque bout, hauteur jusqu’au côté plat', () => {
  const depths = [10, 20, 15, 25, 12];
  const { rgb, w, h, centers } = keyPhoto(depths);
  const seg = segment(maskOf(rgb, w, h), w, h);
  const res = denseProfile(seg, rgbToGray(rgb, w, h), { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800, mmPerPx: 0.02 });
  assert.ok(res?.niveaux && res.dents);
  // Lignes des deux bords : dent la plus haute à 100 px au-dessus du dos, côté plat sur le dos.
  assert.ok(Math.abs(res!.niveaux!.haut - 100) < 2, `haut ${res!.niveaux!.haut}`);
  assert.ok(Math.abs(res!.niveaux!.bas) < 2, `bas ${res!.niveaux!.bas}`);
  assert.deepEqual(res!.niveaux!.source, { haut: 'maximum', bas: 'minimum' });
  assert.equal(res!.niveaux!.sousOutils.length, 10);
  const dents = res!.dents!;
  assert.equal(dents.length, 6, '5 creux → 6 dents');
  assert.ok(dents.every((d) => d.bord === 'haut'));
  assert.deepEqual(dents.map((d) => d.index), [1, 2, 3, 4, 5, 6]);
  // Chaque dent est entre deux creux voisins, à pleine hauteur de lame (100 px = 2 mm).
  for (let k = 1; k < 5; k++) assert.ok(dents[k].xPx + 620 > centers[k - 1] && dents[k].xPx + 620 < centers[k], `dent ${k + 1} en x=${dents[k].xPx + 620}`);
  dents.forEach((d) => {
    assert.ok(Math.abs(d.hauteurPx - 100) < 2.5, `dent ${d.index} : ${d.hauteurPx} px`);
    assert.ok(Math.abs((d.hauteurMm ?? 0) - 2) < 0.06, `dent ${d.index} : ${d.hauteurMm} mm`);
    assert.ok(Math.abs(d.sommet[1] - 380) < 2.5 && Math.abs(d.pied[1] - 480) < 2.5, `sommet ${d.sommet} pied ${d.pied}`);
  });
});

test('outil dents : lame non taillée → aucune dent ; double profil → dents des deux bords, hauteur jusqu’au bord opposé', () => {
  const plate = keyPhoto([]);
  const lisse = denseProfile(segment(maskOf(plate.rgb, plate.w, plate.h), plate.w, plate.h), rgbToGray(plate.rgb, plate.w, plate.h), { origin: [620, 480], u: [1, 0], n: [0, -1], lengthPx: 800 });
  assert.deepEqual(lisse?.dents, []);
  const { rgb, w, h } = doublePhoto([10, 20, 15, 25, 12], [14, 22, 18, 9]);
  const res = denseProfile(segment(maskOf(rgb, w, h), w, h), rgbToGray(rgb, w, h), { origin: [620, 500], u: [1, 0], n: [0, -1], lengthPx: 800 });
  const haut = res!.dents!.filter((d) => d.bord === 'haut'), bas = res!.dents!.filter((d) => d.bord === 'bas');
  assert.equal(haut.length, 6, '5 creux en haut → 6 dents');
  assert.equal(bas.length, 5, '4 creux en bas → 5 dents');
  // Lame de 100 px entre les sommets des deux bords : chaque dent mesure ≈ 100 px jusqu'à la ligne du bord opposé.
  [...haut, ...bas].forEach((d) => assert.ok(Math.abs(d.hauteurPx - 100) < 3, `${d.bord} ${d.index} : ${d.hauteurPx}`));
  // Les sommets du bas sont sur le bord du bas (y ≈ 480), leurs pieds sur la ligne du haut (y ≈ 380).
  bas.forEach((d) => assert.ok(Math.abs(d.sommet[1] - 480) < 3 && Math.abs(d.pied[1] - 380) < 3, `bas ${d.index} : sommet ${d.sommet} pied ${d.pied}`));
});

test('comptage des creux : deux coupes serrées séparées par une vraie dent restent deux creux ; deux minima d’une même coupe en font un', async () => {
  const { findCreux } = await import('../src/analysis/mesure/dense-profile');
  // Lame de 100 px de haut (pas 1 px) : deux coupes de 30 px de profondeur à 22 px d'écart (< 30 % de la hauteur),
  // séparées par une dent qui remonte au niveau nominal.
  const nominal = 100;
  const coupe = (x: number, c: number, w: number, d: number) => Math.max(0, d * (1 - Math.abs(x - c) / w));
  const serrees = Array.from({ length: 200 }, (_, x) => nominal - coupe(x, 80, 10, 30) - coupe(x, 102, 10, 30));
  assert.equal(findCreux(serrees, 200, nominal, 2, 1, 100).length, 2);
  // Une seule coupe au fond légèrement bosselé (bosse de 3 px) : un seul creux.
  const bosse = Array.from({ length: 200 }, (_, x) => nominal - coupe(x, 90, 25, 30) + (x === 90 ? 3 : 0));
  assert.equal(findCreux(bosse, 200, nominal, 2, 1, 100).length, 1);
});
