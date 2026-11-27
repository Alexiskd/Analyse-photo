import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OUTILS, PerceptronBank, cleDescriptor, photoDescriptor, typeDescriptor } from '../src/analysis/apprentissage/perceptrons';

process.env.PERCEPTRONS_FILE = join(tmpdir(), `perceptrons-${process.pid}.json`);

test('chaque outil a un ou deux perceptrons (hors calibrage de la profondeur)', () => {
  const byTool = new Map<string, number>();
  // Les 13 perceptrons de calibrage de la profondeur réelle (« profondeur/<outil> ») sont à part.
  for (const d of OUTILS) if (d.outil !== 'profondeur') byTool.set(d.outil, (byTool.get(d.outil) ?? 0) + 1);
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
  assert.ok(bank.predict('butee', 'decalage', cle) <= 0.15);
  const t = typeDescriptor(cle, { creux: 5, depthMax: 30, depthStd: 8, nominal: 100, removedPercent: 12 });
  assert.equal(t.length, cle.length + 4);
  await bank.flush();
});

test('profondeur réelle : 13 perceptrons de 10 sous-outils chacun', async () => {
  const po = OUTILS.filter((d) => d.outil === 'profondeur');
  assert.equal(po.length, 13);
  const bank = new PerceptronBank();
  await bank.load(null);
  const x = [0.5, 0.2, 0.1, 0, 1, 0.3, 0.2, 0.1, 0.05, 0];
  assert.equal(bank.predict('profondeur', 'echelle', x), 0);
  for (let i = 0; i < 100; i++) bank.train('profondeur', 'echelle', x, 0.05, 'test');
  assert.ok(Math.abs(bank.predict('profondeur', 'echelle', x) - 0.05) < 0.01);
  await bank.flush();
});

test('sauvegarde des réglages : export des perceptrons entraînés, restauration seulement si plus entraînée', async () => {
  // Banque neuve (sans relire le fichier partagé par les autres tests).
  const a = new PerceptronBank();
  const x = photoDescriptor({ sharp: 500, glare: 1, dark: 3 }, 2000, 1500);
  for (let i = 0; i < 20; i++) a.train('photo', 'nettete', x, 1, 'test');
  const saved = a.exportState();
  assert.deepEqual(Object.keys(saved), ['photo/nettete']);
  assert.equal(saved['photo/nettete'].updates, 20);
  // Base neuve : tout est restauré, la sortie est la même.
  const b = new PerceptronBank();
  assert.equal(b.importState(saved, 'test'), 1);
  assert.equal(b.predict('photo', 'nettete', x), a.predict('photo', 'nettete', x));
  assert.equal(b.updates('photo', 'nettete'), 20);
  // Base plus entraînée que la sauvegarde : rien n'est écrasé.
  for (let i = 0; i < 5; i++) b.train('photo', 'nettete', x, 0, 'test');
  const before = b.predict('photo', 'nettete', x);
  assert.equal(b.importState(saved, 'test'), 0);
  assert.equal(b.predict('photo', 'nettete', x), before);
  // Sauvegarde abîmée ou inconnue : ignorée.
  assert.equal(b.importState({ 'inconnu/x': { poids: [1], biais: 0, updates: 99 }, 'photo/eclairage': { poids: 'x' as unknown as number[], biais: 0, updates: 9 } }, 'test'), 0);
  await a.flush();
  await b.flush();
});
