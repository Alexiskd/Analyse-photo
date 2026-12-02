import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOf } from './helpers';
import { keyFrame, segment } from '../src/analysis/mesure/segmentation';
import { autoKeyEnds } from '../src/analysis/mesure/key-ends';
import { mesurerGabarit, placerGabarit } from '../src/analysis/mesure/gabarit';
import type { Point } from '../src/analysis/analysis.types';

/**
 * Clé synthétique (unités « clé » : tête x ∈ [0, 320), cran en x = 320, pointe en x = 1120, dos en y = 100, haut de
 * lame en y = 0, tête jusqu'à y = −180), à l'échelle `sc` px par unité, tournée de `deg`, taillée ou non.
 */
function cle(sc: number, deg: number, taillee: boolean) {
  const [w, h] = [1700, 1100];
  const [cx, cy] = [850, 550];
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const toImg = (kx: number, ky: number): Point => {
    const X = (kx - 560) * sc, Y = (ky - 50) * sc;
    return [X * c - Y * s + cx, X * s + Y * c + cy];
  };
  const toKey = (x: number, y: number) => {
    const X = x - cx, Y = y - cy;
    return [(X * c + Y * s) / sc + 560, (-X * s + Y * c) / sc + 50];
  };
  const notch = (kx: number) => (taillee && kx > 420 && kx < 1060 ? Math.max(0, 30 - Math.abs(((kx - 420) % 80) - 40) * 1.4) : 0);
  const tipCut = (kx: number) => (kx > 1080 ? (kx - 1080) * 1.2 : 0);
  const inKey = (kx: number, ky: number) =>
    (kx >= 0 && kx < 320 && ky >= -180 && ky < 100) || (kx >= 320 && kx < 1120 && ky >= notch(kx) + tipCut(kx) && ky < 100);
  const rgb = new Uint8Array(w * h * 3).fill(205);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [kx, ky] = toKey(x, y);
      if (inKey(kx, ky)) rgb.fill(90, (y * w + x) * 3, (y * w + x) * 3 + 3);
    }
  const seg = segment(maskOf(rgb, w, h), w, h);
  return { seg, toImg };
}

test('gabarit mesuré sur la page du catalogue (ébauche en taille réelle), puis posé sur une clé taillée', () => {
  // Page : 1 unité clé = 1 px, 0,05 mm/px → lame 40 mm, largeur 5 mm, tête 16 mm, cran 9 mm.
  const page = cle(1, 0, false);
  const fp = keyFrame(page.seg)!;
  const g = mesurerGabarit(page.seg, fp, page.toImg(320, 0), page.toImg(1120, 50), 0.05, 'TEST1');
  assert.ok(g, 'gabarit illisible');
  assert.ok(Math.abs(g.longueurMm - 40) < 0.6, `longueur ${g.longueurMm}`);
  assert.ok(Math.abs(g.largeurMm - 5) < 0.3, `largeur ${g.largeurMm}`);
  assert.ok(Math.abs(g.teteMm - 16) < 0.6, `tête ${g.teteMm}`);
  assert.ok(g.cranMm > 7, `cran ${g.cranMm}`);

  for (const [sc, deg, depart] of [[1.25, 20, 370], [1, 0, 260], [0.9, -35, 330]] as Array<[number, number, number]>) {
    // Photo : clé taillée, échelle et angle différents de la page, cran de départ faux (`depart` au lieu de 320).
    const photo = cle(sc, deg, true);
    const f = keyFrame(photo.seg)!;
    const auto = autoKeyEnds(photo.seg, { frame: f });
    assert.ok(auto);
    const p = placerGabarit(photo.seg, f, photo.toImg(depart, 0), auto.tip, [g]);
    assert.ok(p, `gabarit non posé (${sc}, ${deg}°)`);
    assert.equal(p.reference, 'TEST1');
    const ax = photo.toImg(0, 100), ax1 = photo.toImg(1, 100);
    const le = (q: Point) => ((q[0] - ax[0]) * (ax1[0] - ax[0]) + (q[1] - ax[1]) * (ax1[1] - ax[1])) / sc ** 2;
    const ht = (q: Point) => ((q[0] - ax[0]) * (ax1[1] - ax[1]) * -1 + (q[1] - ax[1]) * (ax1[0] - ax[0])) / sc ** 2;
    const cas = `(${sc}, ${deg}°, coût ${p.cout})`;
    assert.ok(Math.abs(le(p.butee) - 320) < 5, `butée à x = ${le(p.butee).toFixed(1)} (320) ${cas}`);
    assert.ok(Math.abs(le(p.tip) - 1120) < 6, `pointe à x = ${le(p.tip).toFixed(1)} (1120) ${cas}`);
    // Haut de lame de l'ébauche (y = 0) et dos (y = 100), malgré les creux : 100 unités entre les deux.
    for (const q of [...p.dos, ...p.haut]) assert.ok(Math.abs(le(q) - 320) < 5 || Math.abs(le(q) - 1120) < 6, `extrémité ${le(q).toFixed(1)} ${cas}`);
    assert.ok(Math.abs(Math.abs(ht(p.haut[0]) - ht(p.dos[0])) - 100) < 5, `largeur ${Math.abs(ht(p.haut[0]) - ht(p.dos[0])).toFixed(1)} ${cas}`);
    // Échelle : sc px par unité = 20·sc px par mm.
    assert.ok(Math.abs(p.pxParMm / (20 * sc) - 1) < 0.03, `échelle ${p.pxParMm} px/mm ${cas}`);
  }
});

test('aucun gabarit proche : rien de posé', () => {
  const photo = cle(1, 0, true);
  const f = keyFrame(photo.seg)!;
  const autre = { reference: 'X', longueurMm: 10, largeurMm: 5, teteMm: 30, cranMm: 1, haut: new Array(48).fill(5), bas: new Array(48).fill(0) };
  assert.equal(placerGabarit(photo.seg, f, photo.toImg(320, 0), photo.toImg(1120, 50), [autre]), null);
});
