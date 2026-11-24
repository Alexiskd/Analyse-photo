import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkers } from '../src/analysis/claude-markers.logic';

test('repères IA : remise à l’échelle de la photo originale et filtrage', () => {
  const res = parseMarkers(
    {
      markers: [
        { edge: [100, 50], bottom: [100, 80] },
        { edge: [5000, 50], bottom: [100, 80] }, // hors image
        { edge: [1, 2] }, // incomplet
        { edge: ['a', 2], bottom: [1, 2] }, // invalide
      ],
      note: 'ok',
    },
    0.5,
    1000,
    800,
  );
  assert.deepEqual(res.annotations, [[[200, 100], [200, 160]]]);
  assert.equal(res.note, 'ok');
});

test('repères IA : réponse vide', () => {
  assert.deepEqual(parseMarkers(undefined, 1, 10, 10), { annotations: [], note: '' });
});
