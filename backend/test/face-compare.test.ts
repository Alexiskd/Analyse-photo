import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareFaces } from '../../frontend/src/lib/compare';

// Repère X,Y : origine (0, 100), X vers la droite, Y vers le haut de l'image ; 0,1 mm par pixel.
const axes = { frame: { origin: [0, 100], u: [1, 0], n: [0, -1] }, keyLengthMm: 30, stepMm: 1, mmPerPx: 0.1, unit: 'mm' } as any;
/** Repère vertical à x (px), du bas de la clé jusqu'à la profondeur `mm` (point haut à y = 100 − mm / 0,1). */
const mk = (x: number, mm: number) => [[x, 100], [x, 100 - mm / 0.1]] as any;

test('profondeurs identiques : tout concorde, appariement par rang le long de X', () => {
  const recto = { annotations: [mk(50, 3), mk(20, 2), mk(80, 4)], axes };
  const verso = { annotations: [mk(21, 2.05), mk(49, 3), mk(81, 3.98)], axes };
  const c = compareFaces(recto, verso, 0.1);
  assert.equal(c.rows.length, 3);
  assert.equal(c.agree, 3);
  assert.deepEqual(c.rows.map((r) => r.rectoIndex), [2, 1, 3]);
  assert.deepEqual(c.rows.map((r) => r.versoIndex), [1, 2, 3]);
  assert.ok(c.rows.every((r) => !r.mismatch));
  assert.match(c.message, /Les 3 profondeurs concordent/);
});

test('écart au-delà de la tolérance : ligne signalée', () => {
  const c = compareFaces({ annotations: [mk(20, 2), mk(50, 3)], axes }, { annotations: [mk(20, 2), mk(50, 3.4)], axes }, 0.1);
  assert.equal(c.agree, 1);
  assert.equal(c.rows[1].mismatch, true);
  assert.equal(c.rows[1].diff, 0.4);
  assert.equal(c.maxDiff, 0.4);
  assert.match(c.message, /1 profondeur sur 2 à vérifier/);
});

test('repère manquant sur une face', () => {
  const c = compareFaces({ annotations: [mk(20, 2), mk(50, 3)], axes }, { annotations: [mk(20, 2)], axes });
  assert.equal(c.rows.length, 2);
  assert.equal(c.rows[1].verso, null);
  assert.equal(c.rows[1].mismatch, true);
  assert.match(c.message, /2 au recto, 1 au verso/);
});

test('sans échelle en mm : rien à comparer', () => {
  const c = compareFaces({ annotations: [mk(20, 2)], axes: { ...axes, unit: 'px' } }, { annotations: [mk(20, 2)], axes: null });
  assert.equal(c.rows.length, 0);
  assert.equal(c.maxDiff, null);
});
