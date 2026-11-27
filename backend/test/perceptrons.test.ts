import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OUTILS, PerceptronBank, cleDescriptor, photoDescriptor, typeDescriptor } from '../src/analysis/apprentissage/perceptrons';

process.env.PERCEPTRONS_FILE = join(tmpdir(), `perceptrons-${process.pid}.json`);

test('chaque outil a un ou deux perceptrons', () => {
  const byTool = new Map<string, number>();
  for (const d of OUTILS) byTool.set(d.outil, (byTool.get(d.outil) ?? 0) + 1);
  for (const n of byTool.values()) assert.ok(n >= 1 && n <= 2);
});

test('perceptron neutre avant apprentissage', async () => {
  const bank = new PerceptronBank();
  await bank.load(null);
  const x = photoDescriptor({ sharp: 120, glare: 2, dark: 5 }, 2000, 1500);
  assert.equal(bank.predict('photo', 'nettete', x), 0.5);
  assert.equal(bank.predict('butee', 'decalage', cleDescriptor(x, { lengthPx: 900, widthPx: 200, areaPx: 1e5, imgW: 2000, imgH: 1500, shadow: true, confidence: 0.7 })), 0);
});

test('classe : apprend vers la cible', async () => {
  const bank = new PerceptronBank();
  await bank.load(null);
  const x = photoDescriptor({ sharp: 500, glare: 1, dark: 3 }, 2000, 1500);
  for (let i = 0; i < 30; i++) bank.train('photo', 'nettete', x, 1, 'test');
  assert.ok(bank.predict('photo', 'nettete', x) > 0.8);
  assert.equal(bank.updates('photo', 'nettete'), 30);
  await bank.flush();
});

test('régression : bornée et convergente', async () => {
  const bank = new PerceptronBank();
  await bank.load(null);
  const cle = cleDescriptor(photoDescriptor({ sharp: 200, glare: 0, dark: 0 }, 1600, 1200), { lengthPx: 800, widthPx: 180, areaPx: 9e4, imgW: 1600, imgH: 1200, shadow: false, confidence: 0.9 });
  for (let i = 0; i < 200; i++) bank.train('butee', 'decalage', cle, 0.03, 'test');
  assert.ok(Math.abs(bank.predict('butee', 'decalage', cle) - 0.03) < 0.005);
  for (let i = 0; i < 200; i++) bank.train('butee', 'decalage', cle, 1, 'test');
  assert.ok(bank.predict('butee', 'decalage', cle) <= 0.08);
  const t = typeDescriptor(cle, { creux: 5, depthMax: 30, depthStd: 8, nominal: 100, removedPercent: 12 });
  assert.equal(t.length, cle.length + 4);
  await bank.flush();
});
