import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ajustementGlobal, grilleCreux } from '../src/analysis/mesure/creux-global';
import { formeCreux } from '../src/analysis/mesure/moteur-v';

test('fraise commune : même forme et même pente retrouvées sur tous les creux, centres au sous-pixel', () => {
  const xs = Array.from({ length: 401 }, (_, i) => i * 0.5); // 0..200 px
  const centres = [30.3, 70.1, 110.4, 150.2], fonds = [70, 78, 66, 74];
  const h = xs.map((x, i) => {
    let v = 100;
    centres.forEach((c, k) => (v = Math.min(v, fonds[k] + formeCreux('V-plat', Math.abs(x - c), 1.3, 5))));
    // Un reflet qui abîme le flanc gauche du 2e creux.
    if (x > 60 && x < 63) v += 6;
    return Math.min(100, v) + 0.2 * Math.sin(i * 1.3);
  });
  const fen = centres.map((c) => [Math.round((c - 18) * 2), Math.round((c + 18) * 2)] as [number, number]);
  const g = ajustementGlobal(xs, h, fen, 100)!;
  assert.equal(g.forme, 'V-plat');
  assert.ok(Math.abs(g.pente - 1.3) / 1.3 < 0.15, `pente ${g.pente}`);
  // Creux intacts : au sous-pixel ; creux au reflet : décalé de moins de 0,7 px par la fraise commune…
  g.creux.forEach((c, k) => assert.ok(Math.abs(c.x - centres[k]) < (k === 1 ? 0.7 : 0.3), `creux ${k + 1} : ${c.x} au lieu de ${centres[k]}`));
  // … et ramené à moins de 0,3 px par la grille des positions.
  const gr = grilleCreux(g.creux.map((c) => c.x))!;
  gr.positions.forEach((p, k) => assert.ok(Math.abs(p - centres[k]) < 0.3, `grille ${k + 1} : ${p}`));
});

test('grille : pas et départ ajustés, creux manqué signalé, faux creux hors grille', () => {
  // Pas de 40 px depuis 30 ; le creux à 110 manque ; un faux creux à 132.
  const g = grilleCreux([30.2, 69.8, 132, 150.1, 190.3])!;
  assert.ok(Math.abs(g.pas - 40) < 0.5, `pas ${g.pas}`);
  assert.ok(Math.abs(g.x0 - 30) < 0.6, `x0 ${g.x0}`);
  assert.deepEqual(g.horsGrille, [false, false, true, false, false]);
  assert.ok(g.manquants.some((m) => Math.abs(m - 110) < 1), `manquants ${g.manquants}`);
});
