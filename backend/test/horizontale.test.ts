import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyFrame, segment } from '../src/analysis/mesure/segmentation';
import { bottomAlign } from '../src/analysis/mesure/bottom-align';
import { HORIZONTALE_SOUS_OUTILS, droiteRobuste, horizontale, sommets } from '../src/analysis/mesure/horizontale';
import { PerceptronBank } from '../src/analysis/apprentissage/perceptrons';

/** Clé de synthèse tournée de `rot` degrés : dents en haut (`dents`), en bas aussi (`double`), mêmes dents des deux côtés (`symetrique`). */
function cle(o: { rot: number; dents?: boolean; double?: boolean; symetrique?: boolean }) {
  const W = 1000, H = 800;
  const alpha = new Uint8Array(W * H);
  const rot = (o.rot * Math.PI) / 180, c = Math.cos(rot), s = Math.sin(rot);
  const taille = (x: number) => 16 * Math.abs(Math.sin((x - 160) / 19)) * (0.4 + 0.6 * Math.abs(Math.sin(x / 67)));
  const dedans = (x: number, y: number) => {
    const hx = x - 80;
    let haut = 30, bas = -30;
    if ((o.dents || o.double) && x > 200 && x < 540) haut = 30 - taille(x);
    if (o.double && x > 200 && x < 540) bas = -30 + (o.symetrique ? taille(x) : 16 * Math.abs(Math.sin((x - 150) / 23)) * (0.4 + 0.6 * Math.abs(Math.cos(x / 71))));
    const biseau = Math.max(0, x - 540) * 0.5;
    return hx * hx + y * y <= 6400 || (x >= 150 && x <= 580 && y <= haut - biseau && y >= bas + biseau * 0.3);
  };
  for (let Y = 0; Y < H; Y++)
    for (let X = 0; X < W; X++) {
      const dx = X - W / 2, dy = Y - H / 2;
      if (dedans(c * dx + s * dy + 300, -s * dx + c * dy)) alpha[Y * W + X] = 255;
    }
  const seg = segment(alpha, W, H);
  return { seg, f: keyFrame(seg)! };
}
/** Écart (degrés) entre une direction trouvée et la vraie rotation de la clé. */
const ecart = (u: number[], rot: number) => {
  let a = ((((Math.atan2(u[1], u[0]) * 180) / Math.PI - rot + 540) % 360) - 180);
  if (a > 90) a -= 180;
  if (a < -90) a += 180;
  return Math.abs(a);
};

test('horizontale : clé à un profil (ébauche ou taillée) → droite du dos gardée telle quelle', () => {
  for (const o of [{ rot: 0 }, { rot: 17 }, { rot: 17, dents: true }, { rot: -32, dents: true }]) {
    const { seg, f } = cle(o);
    const dos = bottomAlign(seg, f)!, hz = horizontale(seg, f)!;
    assert.equal(hz.source, 'dos', JSON.stringify(o));
    assert.deepEqual(hz.u, dos.u);
    assert.deepEqual(hz.point, dos.point);
    assert.ok(ecart(hz.u, o.rot) < 0.1, `${JSON.stringify(o)} : ${ecart(hz.u, o.rot)}°`);
    assert.equal(hz.sousOutils[8], 0, 'bas sans dents');
    assert.equal(hz.dosFiable, 1);
  }
});

test('horizontale : dix sous-outils entre 0 et 1, directions en degrés', () => {
  const { seg, f } = cle({ rot: 17, double: true });
  const hz = horizontale(seg, f)!;
  assert.equal(HORIZONTALE_SOUS_OUTILS.length, 10);
  assert.equal(hz.sousOutils.length, 10);
  assert.ok(hz.sousOutils.every((v) => v >= 0 && v <= 1), hz.sousOutils.join(' '));
  assert.equal(hz.anglesDeg.length, 6);
  assert.ok(hz.anglesDeg.every((a) => a !== null), 'double profil : les six droites sont mesurables');
});

test('horizontale : clé à double profil → le bas a des dents, les droites symétriques remplacent le dos', () => {
  let somDos = 0, somHz = 0;
  for (const rot of [0, 17, -32, 64, 140]) {
    const { seg, f } = cle({ rot, double: true });
    const dos = bottomAlign(seg, f)!, hz = horizontale(seg, f)!;
    assert.equal(hz.source, 'consensus', `rot ${rot}`);
    assert.ok(hz.sousOutils[8] >= 0.9, `bas à dents ${hz.sousOutils[8]}`);
    assert.ok(hz.dosFiable < 0.5);
    assert.ok(ecart(hz.u, rot) < 0.3, `rot ${rot} : ${ecart(hz.u, rot)}° (dos ${ecart(dos.u, rot)}°)`);
    somDos += ecart(dos.u, rot);
    somHz += ecart(hz.u, rot);
    // La normale reste du même côté que celle du repère.
    assert.ok(hz.n[0] * f.n[0] + hz.n[1] * f.n[1] > 0.9);
  }
  assert.ok(somHz < 0.6 * somDos, `écart moyen ${somHz / 5}° contre ${somDos / 5}° avec le dos seul`);
});

test('horizontale : double profil aux mêmes dents des deux côtés → lame à 0,15° près', () => {
  for (const rot of [0, 25, -50]) {
    const { seg, f } = cle({ rot, double: true, symetrique: true });
    const hz = horizontale(seg, f)!;
    assert.equal(hz.source, 'consensus');
    assert.ok(ecart(hz.u, rot) < 0.15, `rot ${rot} : ${ecart(hz.u, rot)}°`);
  }
});

test('horizontale : la ligne du bas d’un double profil est tangente aux dents les plus basses', () => {
  const { seg, f } = cle({ rot: 0, double: true });
  const hz = horizontale(seg, f)!;
  // Clé non tournée, centrée en y = 400 : bord du bas non taillé à y = 430 (30 px sous l'axe de la lame).
  const bas = hz.n[1] < 0 ? hz.point[1] : 800 - hz.point[1];
  assert.ok(Math.abs(hz.point[1] - 430) < 2.5 || Math.abs(hz.point[1] - 370) < 2.5, `point du bas y = ${hz.point[1]} (${bas})`);
});

test('horizontale : le perceptron « dos-fiable » pèse pour moitié dans la décision', () => {
  const simple = cle({ rot: 17, dents: true }), double = cle({ rot: 17, double: true });
  assert.equal(horizontale(simple.seg, simple.f, undefined, undefined, () => 0)!.dosFiable, 0.5);
  assert.equal(horizontale(simple.seg, simple.f, undefined, undefined, () => 0)!.source, 'dos');
  assert.equal(horizontale(double.seg, double.f, undefined, undefined, () => 0.4)!.source, 'consensus');
  const bank = new PerceptronBank();
  const x = horizontale(double.seg, double.f)!.sousOutils;
  assert.equal(bank.predict('horizontale', 'dos-fiable', x), 0.5);
  for (let i = 0; i < 30; i++) bank.train('horizontale', 'dos-fiable', x, 0, 'test');
  assert.ok(bank.predict('horizontale', 'dos-fiable', x) < 0.25);
});

test('horizontale : outils de base — droite robuste (points aberrants écartés) et sommets (un par bosse)', () => {
  const xs = Array.from({ length: 50 }, (_, i) => i);
  const ys = xs.map((x) => 3 + 0.1 * x);
  ys[10] = 40;
  ys[30] = -25;
  const d = droiteRobuste(xs, ys)!;
  assert.ok(Math.abs(d.b - 0.1) < 1e-6 && Math.abs(d.a - 3) < 1e-6);
  assert.equal(d.gardes, 48);
  assert.equal(droiteRobuste([1, 2], [1, 2]), null);
  const v = Array.from({ length: 120 }, (_, i) => 10 * Math.max(0, 1 - Math.abs((i % 40) - 20) / 8));
  assert.deepEqual(sommets(v, 3, 3), [20, 60, 100]);
  assert.deepEqual(sommets(new Array(50).fill(5), 3, 3), []);
});
