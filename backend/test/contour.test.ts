import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contourBrut, contourImages } from '../src/analysis/identification/contour';
import { segmentKey } from './helpers-contour';

test('contour : clé gardée sur fond blanc, silhouette pleine sans détail, proportions mesurées', () => {
  const input = segmentKey();
  const b = contourBrut(input);
  assert.ok(b, 'clé détourée');
  if (!b) return;
  assert.equal(b.photo.length, b.width * b.height * 3);
  // Coin du recadrage : fond blanc dans les deux images.
  assert.deepEqual([...b.photo.subarray(0, 3)], [255, 255, 255]);
  assert.deepEqual([...b.silhouette.subarray(0, 3)], [255, 255, 255]);
  // La silhouette n'a que deux teintes (clé sombre, fond blanc) : aucun texte ni détail intérieur n'y passe.
  const teintes = new Set<number>();
  for (let i = 0; i < b.silhouette.length; i += 3) teintes.add(b.silhouette[i]);
  assert.deepEqual([...teintes].sort((x, y) => x - y), [28, 255]);
  // La photo détourée garde la couleur de la clé là où la silhouette est sombre.
  let i = 0;
  while (b.silhouette[i] === 255) i += 3;
  assert.deepEqual([...b.photo.subarray(i, i + 3)], [120, 110, 90]);
  assert.ok(b.mesures && b.mesures.longueurSurLame > 3 && b.mesures.teteSurLame > 1.5 && b.mesures.lameSurLongueur > 0.4 && b.mesures.lameSurLongueur < 1, JSON.stringify(b.mesures));
});

test('contour : images encodées (JPEG pour Google, PNG pour Claude), 1200 et 1000 px au plus', async () => {
  const im = await contourImages(segmentKey());
  assert.ok(im);
  if (!im) return;
  assert.deepEqual([...im.photo.subarray(0, 3)], [0xff, 0xd8, 0xff], 'JPEG');
  assert.deepEqual([...im.silhouette.subarray(1, 4)], [0x50, 0x4e, 0x47], 'PNG');
  assert.ok(im.silhouette.length < 60_000, `silhouette légère (${im.silhouette.length} octets)`);
});
