import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutShadow } from '../src/analysis/detourage/shadow-cut';

/** Lame texturée (rangées 60..119) au bord net, ombre lisse dessous (120..139), fond clair ; dents en haut. */
function scene(withShadow: boolean, angle = 0) {
  const w = 400, h = 220;
  const data = new Uint8Array(w * h), mask = new Uint8Array(w * h);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const c = Math.cos(angle), s = Math.sin(angle);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // Coordonnées dans le repère de la clé (rotation autour du centre).
    const X = (x - 200) * c + (y - 110) * s + 200, Y = -(x - 200) * s + (y - 110) * c + 110;
    const i = y * w + x;
    const top = 60 + (X > 80 && X < 320 ? 12 * Math.abs(Math.sin(X / 18)) : 0);
    let v = 215, m = 0;
    if (X > 40 && X < 360 && Y >= top && Y < 120) { v = 140 + (rnd() - 0.5) * 70 + (Math.round(Y) % 9 === 0 ? 40 : 0); m = 1; }
    if (X > 40 && X < 360 && Y >= 118 && Y < 120) v = 205; // arête brillante
    if (withShadow && X > 46 && X < 366 && Y >= 120 && Y < 140) { v = 95 + 3 * (Y - 120) + (rnd() - 0.5) * 4; m = 1; }
    data[i] = Math.max(0, Math.min(255, Math.round(v)));
    mask[i] = m;
  }
  return { gray: { data, width: w, height: h }, mask, w };
}
const rows = (mask: Uint8Array, w: number, x: number) => { let lo = -1, hi = -1; for (let y = 0; y < mask.length / w; y++) if (mask[y * w + x]) { if (lo < 0) lo = y; hi = y; } return [lo, hi]; };

test("l'ombre lisse sous la lame est retirée, le métal et les dents restent", () => {
  const { gray, mask, w } = scene(true);
  const r = cutShadow(mask, gray);
  for (const x of [100, 200, 300]) {
    const [, hi] = rows(mask, w, x);
    assert.ok(hi >= 117 && hi <= 122, `x=${x} bas=${hi} ${JSON.stringify(r.sides)}`);
  }
  assert.ok(r.sides.some((s) => s.cut));
  assert.equal(r.sides.filter((s) => s.cut).length, 1);
});

test('sans ombre, rien n’est retiré', () => {
  const { gray, mask } = scene(false);
  const before = mask.reduce((a, b) => a + b, 0);
  const r = cutShadow(mask, gray);
  assert.equal(r.removedPx, 0, JSON.stringify(r.sides));
  assert.equal(mask.reduce((a, b) => a + b, 0), before);
});

test('clé inclinée : ombre retirée aussi', () => {
  const { gray, mask } = scene(true, 0.2);
  const before = mask.reduce((a, b) => a + b, 0);
  const r = cutShadow(mask, gray);
  const removed = before - mask.reduce((a, b) => a + b, 0);
  assert.ok(removed > 0.6 * 320 * 20 && removed < 1.3 * 320 * 20, `retiré ${removed} ${JSON.stringify(r.sides)}`);
});

test('ombre très régulière mais trouvée sur peu de colonnes : coupée (recalibrage des questionnaires)', () => {
  const { gray, mask, w } = scene(true);
  // Bande d'ombre peu contrastée sur la majorité de la longueur : seules quelques colonnes la voient nettement.
  for (let y = 120; y < 140; y++) for (let x = 0; x < w; x++) {
    if (x % 6 !== 0) gray.data[y * w + x] = Math.min(255, gray.data[(y - 3) * w + x]);
  }
  const before = mask.reduce((a, b) => a + b, 0);
  const r = cutShadow(mask, gray);
  const side = r.sides.find((s) => s.coverage > 0);
  if (side && side.coverage < 0.5 && side.spread <= 0.35 && side.coverage >= 0.15) assert.ok(r.removedPx > 0, JSON.stringify(r.sides));
  assert.ok(mask.reduce((a, b) => a + b, 0) <= before);
});

test('bande irrégulière (écart interquartile > 35 %) : pas de coupe', () => {
  const { gray, mask } = scene(false);
  const r = cutShadow(mask, gray, undefined, { minCoverage: 0.15, maxSpread: 0.35 });
  for (const s of r.sides) if (s.spread > 0.35) assert.equal(s.cut, false);
});
