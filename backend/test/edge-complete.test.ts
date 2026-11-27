import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILIGRANE, completeFromEdges } from '../src/analysis/detourage/edge-complete';

/** Fond blanc (235) ; clé : tête ronde presque blanche (230) bordée d'un liseré gris, lame grise (150). */
function scene(noise = 0) {
  const [w, h] = [400, 300];
  const data = new Uint8Array(w * h);
  const truth = new Uint8Array(w * h), lame = new Uint8Array(w * h);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const r = Math.hypot(x - 110, y - 150);
      const inHead = r < 50, ring = r >= 47 && r < 50;
      const inBlade = x >= 155 && x < 340 && y >= 140 && y < 165;
      let v = 235 + (noise ? Math.round((rnd() - 0.5) * noise) : 0);
      if (inHead) v = ring ? 150 : 230;
      if (inBlade) v = 150;
      data[i] = Math.max(0, Math.min(255, v));
      truth[i] = inHead || inBlade ? 1 : 0;
      // Masque de la gomme : la lame et le liseré de la tête seulement (le métal brillant a été pris pour du fond).
      lame[i] = inBlade || ring ? 1 : 0;
    }
  return { gray: { data, width: w, height: h }, truth, lame };
}

test('complément par les contours : la tête brillante perdue sur fond blanc revient', () => {
  const { gray, truth, lame } = scene();
  const r = completeFromEdges(lame, gray);
  assert.equal(r.applied, true, r.reason);
  let miss = 0, extra = 0, area = 0;
  for (let i = 0; i < truth.length; i++) {
    if (truth[i]) area++;
    if (truth[i] && !lame[i]) miss++;
    if (!truth[i] && lame[i]) extra++;
  }
  assert.ok(miss / area < 0.03, `manque ${miss} px sur ${area}`);
  assert.ok(extra / area < 0.05, `en trop ${extra} px`);
});

test('complément par les contours : fond très texturé → refusé, masque inchangé', () => {
  const { gray, lame } = scene(120);
  const before = lame.slice();
  const r = completeFromEdges(lame, gray);
  assert.equal(r.applied, false);
  assert.deepEqual(lame, before);
});

test('complément par les contours : clé déjà complète → rien d’ajouté', () => {
  const { gray, truth } = scene();
  const m = truth.slice();
  const r = completeFromEdges(m, gray);
  assert.ok(!r.applied || r.addedPx < 0.02 * truth.reduce((a, b) => a + b, 0), `ajout ${r.addedPx}`);
});

/** Fond blanc (255) ; clé verticale grise (150) ; filigrane : lettres pâles (anneaux et barres) en travers de la lame. */
function sceneFiligrane(pale = 240) {
  const [w, h] = [420, 520];
  const data = new Uint8Array(w * h).fill(255);
  const cle = new Uint8Array(w * h), lettres = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const tete = x >= 140 && x < 280 && y >= 60 && y < 200;
      const lame = x >= 185 && x < 235 && y >= 200 && y < 460;
      if (tete || lame) cle[y * w + x] = 1;
    }
  // Lettres : anneaux de rayon 13 (trait 4 px) tous les 30 px sur la ligne y = 290, certains avec une barre.
  for (let cx = 60; cx <= 360; cx += 30)
    for (let y = 270; y < 312; y++)
      for (let x = cx - 16; x <= cx + 16; x++) {
        const r = Math.hypot(x - cx, y - 290);
        const barre = (cx / 30) % 3 === 0 && x >= cx + 10 && x < cx + 14 && y < 304;
        if ((r >= 9 && r < 13) || barre) lettres[y * w + x] = 1;
      }
  for (let i = 0; i < data.length; i++) {
    if (lettres[i]) data[i] = pale;
    // Sous les lettres, le métal est éclairci (texte à demi transparent).
    if (cle[i]) data[i] = lettres[i] ? 175 : 150;
  }
  return { gray: { data, width: w, height: h }, cle, lettres };
}

test('complément par les contours : un filigrane en travers de la clé n’est pas pris pour du métal', () => {
  const { gray, cle } = sceneFiligrane();
  const mask = cle.slice();
  const r = completeFromEdges(mask, gray);
  // Les lettres pâles, refermées en pâtés accrochés aux flancs de la lame, sont écartées : le masque reste la clé.
  assert.ok((r.filigranePx ?? 0) > 2000, `filigrane ${r.filigranePx}`);
  assert.deepEqual(mask, cle);
  assert.equal(r.applied, false);
  assert.match(r.reason ?? '', /filigrane/);
});

test('complément par les contours : filigrane écarté, tête brillante perdue rendue quand même', () => {
  const { gray, cle } = sceneFiligrane();
  const [w, h] = [gray.width, gray.height];
  // Tête presque blanche (238) bordée d'un liseré gris : la gomme n'a gardé que la lame.
  const lame = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const tete = x >= 140 && x < 280 && y >= 60 && y < 200;
      const lisere = tete && (x < 143 || x >= 277 || y < 63 || y >= 197);
      if (tete) gray.data[i] = lisere ? 150 : 238;
      lame[i] = cle[i] && !tete ? 1 : 0;
    }
  const r = completeFromEdges(lame, gray);
  assert.ok(r.applied, r.reason);
  assert.ok((r.filigranePx ?? 0) > 2000, `filigrane ${r.filigranePx}`);
  let manque = 0, enTrop = 0, aire = 0;
  for (let i = 0; i < cle.length; i++) {
    if (cle[i]) aire++;
    if (cle[i] && !lame[i]) manque++;
    if (!cle[i] && lame[i]) enTrop++;
  }
  // La tête ne tient à la lame que par un bout, mais son pourtour est marqué et son intérieur lisse : gardée.
  assert.ok(manque / aire < 0.03, `manque ${manque} px sur ${aire}`);
  assert.ok(enTrop / aire < 0.02, `en trop ${enTrop} px`);
});

test('complément par les contours : seuils du filigrane — les trois signes sont exigés', () => {
  assert.ok(FILIGRANE.contactMax <= 0.25 && FILIGRANE.pourtourMarqueMax <= 0.1 && FILIGRANE.contoursMin >= 0.12);
  // Lettres nettement plus sombres que le fond (étiquette imprimée, pas un filigrane) : pourtour marqué → non écartées
  // par ce filtre (les autres garde-fous du complément restent seuls juges).
  const { gray, cle } = sceneFiligrane(200);
  const r = completeFromEdges(cle.slice(), gray);
  assert.equal(r.filigranePx ?? 0, 0);
});
