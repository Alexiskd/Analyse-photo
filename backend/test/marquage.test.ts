import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distance, reconnaitreMarquage, shape } from '../src/analysis/identification/marquage';
import { MARQUAGE_DONNEES } from '../src/analysis/identification/marques-references';

const lu = (...t: Array<[string, number?]>) => t.map(([text, confidence = 90]) => ({ text, confidence }));

test('marquage : marque et référence exactes', () => {
  const r = reconnaitreMarquage(lu(['SILCA'], ['RO20R']));
  assert.equal(r.marque?.nom, 'SILCA');
  assert.equal(r.reference?.texte, 'RO20R');
  assert.equal(r.serrure, 'RONIS');
  assert.deepEqual(r.equivalents?.JMA, ['RO-8I']);
});

test('marquage : confusions OCR ajustées (0/O, 1/I, 5/S) et marque à une lettre près', () => {
  const r = reconnaitreMarquage(lu(['VACHETE', 70], ['VAC25', 80]));
  assert.equal(r.marque?.nom, 'VACHETTE');
  assert.equal(r.reference?.texte, 'VAC25');
  const r2 = reconnaitreMarquage(lu(['S1LCA'], ['R020R']));
  assert.equal(r2.marque?.nom, 'SILCA');
  assert.equal(r2.reference?.texte, 'RO20R');
  assert.match(r2.message, /ajusté/);
});

test('marquage : marque coupée en plusieurs mots (MUL T LOCK)', () => {
  const r = reconnaitreMarquage(lu(['MUL'], ['T'], ['LOCK']));
  assert.equal(r.marque?.nom, 'MULTLOCK');
});

test('marquage : référence JMA → fabricant déduit, serrure par équivalence', () => {
  const r = reconnaitreMarquage(lu(['YA-11D']));
  assert.equal(r.reference?.texte, 'YA-11D');
  assert.equal(r.fabricant, 'JMA');
  assert.equal(r.serrure, 'YALE');
});

test('marquage : référence inconnue gardée par motif, rien lu → message', () => {
  const r = reconnaitreMarquage(lu(['QX77']));
  assert.equal(r.reference?.source, 'motif');
  assert.equal(reconnaitreMarquage([]).message, 'Aucun marquage lisible sur la clé.');
});

test('marquage : outils (distance, forme) et petit JSON', () => {
  assert.equal(distance('VACHETE', 'VACHETTE'), 1);
  assert.equal(shape('R0-2OR'), shape('RO20R'));
  assert.ok(MARQUAGE_DONNEES.marques.length >= 70);
  assert.ok(MARQUAGE_DONNEES.equivalences.length >= 25);
  assert.equal(new Set(MARQUAGE_DONNEES.marques.map((m) => m.nom)).size, MARQUAGE_DONNEES.marques.length);
});

test('marquage : miettes de 2 lettres lues sur le métal → ni fausse marque ni fausse référence', () => {
  // Lectures réelles du rapport des scans (aucun marquage lisible) : avant, « ASSAABLOY · AAA1 » était annoncé.
  const r = reconnaitreMarquage(lu(['AA', 62], ['SA', 58], ['AN', 55], ['AAA', 60], ['NN', 50], ['LN', 45], ['COLON', 48], ['NA', 52], ['LON', 44], ['OR', 61], ['EX', 47], ['LA', 66]));
  assert.equal(r.marque, null, r.message);
  assert.equal(r.reference, null, r.message);
  const r2 = reconnaitreMarquage(lu(['AN', 60], ['SN', 55], ['SE', 50], ['JJ', 48], ['NA', 61], ['JA', 59]));
  assert.equal(r2.marque, null);
  assert.equal(r2.reference, null);
  // « GITY » lu sur une clé City : marque reconnue à une lettre près.
  assert.equal(reconnaitreMarquage(lu(['GITY', 80], ['AL', 50])).marque?.nom, 'CITY');
});
