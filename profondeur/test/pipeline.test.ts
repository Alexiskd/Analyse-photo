/**
 * Clé synthétique (tête, lame, creux à fond plat de profondeurs connues, légère rotation, bruit) :
 * le pipeline complet doit retrouver chaque profondeur à ± 0,6 px.
 * Lancer : node --experimental-strip-types --test test/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment, toRaster } from '../src/lib/segment.ts';
import { autoHandles, frameFromHandles } from '../src/lib/frame.ts';
import { bladeProfile } from '../src/lib/profile.ts';
import { cutsAtPositions, detectCuts, levelOf, nominalHeight } from '../src/lib/cuts.ts';

const W = 1200, H = 700;
const BLADE = 120; // hauteur de lame (px)
const BUTEE = 260; // x de la butée (fin de la tête)
const TIP = 1050;
const CUTS = [ // position depuis la butée, profondeur (px)
  { x: 70, d: 20 }, { x: 160, d: 45 }, { x: 250, d: 10 }, { x: 340, d: 35 }, { x: 430, d: 55 }, { x: 520, d: 25 },
];

/** Hauteur de la lame (repère clé) à la position s depuis la butée. */
let V = false; // creux en V (pointe vive) au lieu du fond plat
function height(s: number): number {
  if (s < 0) return s > -150 ? 260 : -1; // tête
  if (s > TIP - BUTEE) return -1;
  let h = BLADE;
  const tipStart = TIP - BUTEE - 90;
  if (s > tipStart) h = BLADE - (s - tipStart) * (BLADE / 95); // biseau de pointe
  for (const c of CUTS) {
    const dx = Math.abs(s - c.x);
    // Creux trapézoïdal : fond plat de 8 px, flancs à 45°.
    const v = V ? BLADE - c.d + dx * 0.9 : dx <= 4 ? BLADE - c.d : BLADE - c.d + (dx - 4);
    h = Math.min(h, v);
  }
  return h;
}

function render(angleDeg: number, dark: boolean): Uint8ClampedArray {
  const a = (angleDeg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const ox = BUTEE, oy = 480; // origine (butée, dos) ; Y vers le nord
  const out = new Uint8ClampedArray(W * H * 4);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let cov = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = x + (sx + 0.5) / 4 - 0.5 - ox, py = y + (sy + 0.5) / 4 - 0.5 - oy;
      const s = px * ca + py * sa;
      const t = -(-px * sa + py * ca); // vers le nord
      const ht = height(s);
      const lowT = s < 0 ? -60 : 0;
      if (t >= lowT && t <= ht) cov++;
    }
    const key = dark ? 60 : 210, bg = dark ? 235 : 40;
    const v = bg + (key - bg) * (cov / 16) + rnd() * 6;
    const i = (y * W + x) * 4;
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

for (const [angle, dark, v] of [[0, true, false], [3.5, true, false], [-2, false, false], [2, true, true]] as const) {
  test(`profondeurs retrouvées (rotation ${angle}°, clé ${dark ? 'sombre' : 'claire'}, creux ${v ? 'en V' : 'à fond plat'})`, () => {
    V = v;
    const mask = segment(toRaster(render(angle, dark), W, H));
    const hd = autoHandles(mask);
    assert.ok(hd, 'poignées automatiques');
    const f = frameFromHandles(mask, hd.B, hd.P);
    assert.ok(f, 'repère');
    const h = bladeProfile(mask, f);
    const nominal = nominalHeight(h);
    assert.ok(Math.abs(nominal - BLADE) < 1, `hauteur de lame ${nominal}`);
    const cuts = detectCuts(h, f, nominal);
    assert.equal(cuts.length, CUTS.length, cuts.map((c) => c.xPx.toFixed(0)).join(','));
    const x0 = cuts[0].xPx - CUTS[0].x; // la butée automatique peut être décalée : on compare les écarts
    cuts.forEach((c, k) => {
      assert.ok(Math.abs(c.depthPx - CUTS[k].d) < 0.6, `coupe ${k + 1} : ${c.depthPx.toFixed(2)} au lieu de ${CUTS[k].d}`);
      assert.ok(Math.abs(c.xPx - x0 - CUTS[k].x) < 1.5, `position coupe ${k + 1}`);
    });
    // Lecture aux positions fabricant.
    const fab = cutsAtPositions(h, f, nominal, CUTS.map((c) => c.x + x0), 3);
    fab.forEach((c, k) => assert.ok(Math.abs(c.depthPx - CUTS[k].d) < 0.6));
  });
}

test('niveaux par pas fabricant', () => {
  assert.deepEqual(levelOf(0.62, 0.3).level, 2);
  assert.equal(levelOf(0.4, 0.3).doubtful, true);
});
