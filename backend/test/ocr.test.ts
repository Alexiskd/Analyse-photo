import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleIdentification, classify, levelAngle, normalize, rotatedSize, unrotate } from '../src/analysis/identification/ocr-text';

test('OCR : classement fabricant / référence / autre', () => {
  assert.equal(classify('Silca'), 'fabricant');
  assert.equal(classify('JMA'), 'fabricant');
  assert.equal(classify('Héraclès'), 'fabricant');
  assert.equal(classify('TE5'), 'reference');
  assert.equal(classify('TE-5D'), 'reference');
  assert.equal(classify('YA4R'), 'reference');
  assert.equal(classify('AB15R'), 'reference');
  assert.equal(classify('MADE'), 'autre');
  assert.equal(classify('SPAIN'), 'autre');
  assert.equal(classify('39'), 'autre');
  assert.equal(normalize(' te-5 d '), 'TE-5D');
});

test('OCR : géométrie des rotations (retour au repère d’origine)', () => {
  assert.deepEqual(rotatedSize(200, 100, 90), [100, 200]);
  const [w, h] = [200, 100];
  // Point (150, 30) tourné de 90° sens horaire autour du centre : (x, y) → (rw − y', …).
  const deg = 90;
  const [rw, rh] = rotatedSize(w, h, deg);
  const a = (deg * Math.PI) / 180;
  const x = 150 - w / 2;
  const y = 30 - h / 2;
  const fwd: [number, number] = [x * Math.cos(a) - y * Math.sin(a) + rw / 2, x * Math.sin(a) + y * Math.cos(a) + rh / 2];
  const back = unrotate(fwd, w, h, deg);
  assert.ok(Math.abs(back[0] - 150) < 1e-9 && Math.abs(back[1] - 30) < 1e-9, `${back}`);
  for (const d of [0, 37, 180, 270]) {
    const [rw2, rh2] = rotatedSize(w, h, d);
    const b = unrotate([rw2 / 2, rh2 / 2], w, h, d);
    assert.ok(Math.abs(b[0] - 100) < 1 && Math.abs(b[1] - 50) < 1, `centre ${b} (${d}°)`);
  }
  // Clé verticale, pointe vers le bas (u = (0, 1)) : −90° la remet à l'horizontale.
  assert.equal(levelAngle([0, 1]), -90);
  assert.equal(levelAngle([1, 0]), -0);
});

test('OCR : fusion des orientations, ordre de la clé, JSON trié', () => {
  const id = assembleIdentification([
    { text: 'SPAIN', confidence: 80, face: 'recto', x: -120, y: 30 },
    { text: 'MADE', confidence: 85, face: 'recto', x: -200, y: 30 },
    { text: 'TE5', confidence: 70, face: 'recto', x: -260, y: 60 },
    { text: 'TE5', confidence: 90, face: 'recto', x: -262, y: 61 },
    { text: 'IN', confidence: 75, face: 'recto', x: -160, y: 30 },
    { text: 'TESA', confidence: 77, face: 'verso', x: -230, y: 40 },
    { text: 'IIII', confidence: 99, face: 'recto', x: 0, y: 0 },
    { text: 'X7', confidence: 20, face: 'recto', x: 0, y: 0 },
  ]);
  assert.deepEqual(id.texts.map((t) => `${t.face}:${t.text}:${t.kind}`), [
    'recto:TE5:reference',
    'recto:MADE:autre',
    'recto:IN:autre',
    'recto:SPAIN:autre',
    'verso:TESA:fabricant',
  ]);
  assert.equal(id.name, 'TE5');
  assert.equal(id.brand, 'TESA');
  assert.deepEqual(id.references, ['TE5']);
  assert.equal(assembleIdentification([]).name, null);
});
