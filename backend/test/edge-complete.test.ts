import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeFromEdges } from '../src/analysis/detourage/edge-complete';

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
