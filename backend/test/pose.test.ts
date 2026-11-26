import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyH, decompose, homography4 } from '../src/analysis/mesure/pose';

type V = [number, number, number];
const rotX = (a: number) => [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
const rotZ = (a: number) => [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];
const mul = (a: number[][], b: number[][]) => a.map((r) => b[0].map((_, j) => r.reduce((s, v, k) => s + v * b[k][j], 0)));
const mv = (a: number[][], v: number[]) => a.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

test('pose : homographie et position de caméra retrouvées (caméra inclinée de 25°)', () => {
  const [f, cx, cy] = [1400, 1000, 750];
  // Caméra au-dessus de la clé : regarde vers −Z de la clé (z caméra = −Z clé), inclinée de 25° autour de X.
  const tilt = (25 * Math.PI) / 180;
  const R = mul(mul(rotX(Math.PI + tilt), rotZ(0.3)), [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  const C: V = [15, -40, 90]; // position de la caméra dans le repère de la clé (mm)
  const t = mv(R, C).map((v) => -v);
  const project = ([X, Y]: [number, number]): [number, number] => {
    const pc = mv(R, [X, Y, 0]).map((v, i) => v + t[i]);
    return [f * (pc[0] / pc[2]) + cx, f * (pc[1] / pc[2]) + cy];
  };
  const model: Array<[number, number]> = [[0, 0], [29, 0], [29, 9.5], [0, 9.5]];
  const image = model.map(project);
  const H = homography4(model, image)!;
  assert.ok(H, 'homographie');
  for (const m of [[10, 3], [25, 8]] as Array<[number, number]>) {
    const a = applyH(H, m);
    const b = project(m);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6, 'point projeté');
  }
  const d = decompose(H, f, cx, cy)!;
  assert.ok(d, 'décomposition');
  d.cameraPosition.forEach((v, i) => assert.ok(Math.abs(v - C[i]) < 0.05, `caméra ${d.cameraPosition} ≠ ${C}`));
  const expectedTilt = (Math.acos(C[2] / Math.hypot(...C)) * 180) / Math.PI;
  assert.ok(Math.abs(d.distanceMm - Math.hypot(...C)) < 0.1);
  // Inclinaison = angle axe optique / normale ; ici l'axe optique ne vise pas forcément l'origine.
  assert.ok(d.tiltDeg > 10 && d.tiltDeg < 40, `inclinaison ${d.tiltDeg} (vers l'origine : ${expectedTilt.toFixed(1)})`);
});

test('pose : photo prise à la verticale → inclinaison nulle', () => {
  const [f, cx, cy] = [1000, 500, 500];
  const model: Array<[number, number]> = [[0, 0], [30, 0], [30, 8], [0, 8]];
  // Vue de dessus à 100 mm : x image = f·X/100 + cx, y image = −f·Y/100 + cy (Y de la clé vers le haut).
  const image = model.map(([X, Y]) => [(f * X) / 100 + cx, (-f * Y) / 100 + cy] as [number, number]);
  const d = decompose(homography4(model, image)!, f, cx, cy)!;
  assert.ok(d.tiltDeg < 0.01, `inclinaison ${d.tiltDeg}`);
  assert.ok(Math.abs(d.cameraPosition[2] - 100) < 1e-6);
});
