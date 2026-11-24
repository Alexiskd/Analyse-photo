import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkers } from '../src/analysis/claude-markers.logic';

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1];

test('repères IA : segments perpendiculaires à la lame, remis à l’échelle', () => {
  // Lame légèrement inclinée : droite de référence (100,300) → (900,340) dans l'image réduite (échelle 0,5).
  const res = parseMarkers(
    {
      reference_line: { start: [100, 300], end: [900, 340] },
      cuts: [{ bottom: [600, 250] }, { bottom: [300, 240] }, { bottom: [5000, 50] }, { bottom: ['a', 1] }],
      note: 'ok',
    },
    0.5,
    2000,
    1000,
  );
  assert.equal(res.annotations.length, 2);
  assert.equal(res.note, 'ok');
  // Triés de l'épaulement vers la pointe, fond d'entaille en premier.
  assert.deepEqual(res.annotations[0][0], [600, 480]);
  assert.deepEqual(res.annotations[1][0], [1200, 500]);
  const axis = [800, 40];
  for (const [a, b] of res.annotations) {
    const seg = [b[0] - a[0], b[1] - a[1]];
    assert.ok(Math.abs(dot(seg, axis)) / Math.hypot(seg[0], seg[1]) / Math.hypot(axis[0], axis[1]) < 1e-9, 'segment non perpendiculaire');
  }
});

test('repères IA : doublons fusionnés', () => {
  const res = parseMarkers(
    { reference_line: { start: [0, 100], end: [1000, 100] }, cuts: [{ bottom: [400, 60] }, { bottom: [405, 62] }, { bottom: [600, 70] }] },
    1,
    1200,
    300,
  );
  assert.deepEqual(res.annotations, [
    [[400, 60], [400, 100]],
    [[600, 70], [600, 100]],
  ]);
});

test('repères IA : réponse vide ou sans droite de référence', () => {
  assert.equal(parseMarkers(undefined, 1, 10, 10).annotations.length, 0);
  assert.equal(parseMarkers({ cuts: [{ bottom: [1, 1] }] }, 1, 10, 10).annotations.length, 0);
});

test('nuage de points : cuvettes, alvéoles et perçages dans le cadre de l’échelle', async () => {
  const { buildPointCloud, parseHoles } = await import('../src/analysis/claude-markers.logic');
  // Cadre : origine (100, 500), X vers la droite, Y vers le haut (dos de la lame en bas).
  const frame = { origin: [100, 500] as [number, number], u: [1, 0] as [number, number], n: [0, -1] as [number, number] };
  const holes = parseHoles({ holes: [{ type: 'percage', center: [150, 240] }, { type: 'alveole', center: [100, 230] }, { type: 'x', center: [9999, 1] }] }, 0.5, 1000, 800);
  assert.deepEqual(holes, [
    { type: 'percage', center: [300, 480] },
    { type: 'alveole', center: [200, 460] },
  ]);
  const cloud = buildPointCloud([[400, 450], [250, 470]], holes, frame, 0.05);
  assert.deepEqual(
    cloud.points.map((p) => [p.numero, p.type, p.x_mm, p.y_mm]),
    [
      [1, 'alveole', 5, 2],
      [2, 'cuvette', 7.5, 1.5],
      [3, 'percage', 10, 1],
      [4, 'cuvette', 15, 2.5],
    ],
  );
  // Repères des cuvettes : du fond jusqu'au pied sur l'axe X (perpendiculaires).
  assert.deepEqual(cloud.annotations, [
    [[250, 470], [250, 500]],
    [[400, 450], [400, 500]],
  ]);
  assert.equal(buildPointCloud([[400, 450]], [], frame, null).points[0].x_mm, null);
});
