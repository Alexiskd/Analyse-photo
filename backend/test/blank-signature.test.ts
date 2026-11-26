import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { maskOf } from './helpers';
import { segment } from '../src/analysis/mesure/segmentation';
import { rgbToGray } from '../src/analysis/mesure/vision';
import { BlankBase, blankSignature } from '../src/analysis/references/blank-signature';

type Model = { headLen: number; headTop: number; headDrop: number; bladeLen: number; tipBevel: number; groove: number };
const A: Model = { headLen: 320, headTop: 180, headDrop: 0, bladeLen: 800, tipBevel: 40, groove: 0.35 };
const B: Model = { headLen: 260, headTop: 120, headDrop: 40, bladeLen: 700, tipBevel: 90, groove: 0.7 };

/** Clé de modèle m (hauteur de lame 100 px × k), taille de coupes `cuts`, tournée de deg, à l'échelle k. */
function photo(m: Model, cuts: number[], deg: number, k: number) {
  const [w, h] = [1700, 1300];
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const total = m.headLen + m.bladeLen;
  const toKey = (x: number, y: number): [number, number] => {
    const X = (x - 850) / k, Y = (y - 650) / k;
    return [X * c + Y * s + total / 2, -X * s + Y * c + 50];
  };
  const notch = (kx: number) => {
    let d = 0;
    cuts.forEach((dep, i) => { d = Math.max(d, dep - Math.abs(kx - (m.headLen + 90 + i * 100)) * 0.9); });
    return d;
  };
  const end = total;
  const bevel = (kx: number) => (kx > end - m.tipBevel ? ((kx - (end - m.tipBevel)) / m.tipBevel) * 70 : 0);
  const inKey = (kx: number, ky: number) =>
    (kx >= 0 && kx < m.headLen && ky >= -m.headTop && ky < 100 + m.headDrop) ||
    (kx >= m.headLen && kx < end && ky >= notch(kx) + bevel(kx) && ky < 100);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [kx, ky] = toKey(x, y);
    let v = 205;
    if (inKey(kx, ky)) {
      v = 95;
      // Rainure (fraisage) : bande plus sombre à la hauteur « groove » de la lame.
      if (kx >= m.headLen && Math.abs(ky - (100 - m.groove * 100)) < 8) v = 60;
    }
    rgb.fill(v, (y * w + x) * 3, (y * w + x) * 3 + 3);
  }
  return { rgb, w, h };
}

const sigOf = (m: Model, cuts: number[], deg: number, k: number) => {
  const { rgb, w, h } = photo(m, cuts, deg, k);
  return blankSignature(segment(maskOf(rgb, w, h), w, h), rgbToGray(rgb, w, h))!;
};

test('base locale : une clé est reconnue comme son ébauche, malgré une autre taille, rotation et échelle', async () => {
  process.env.BLANKS_DB = join(mkdtempSync(join(tmpdir(), 'blanks-')), 'blanks.json');
  const base = new BlankBase();
  await base.learn('AB12', 'Marque A', sigOf(A, [10, 20, 15, 25, 12, 18], 0, 1), 'recto');
  await base.learn('XY99', 'Marque B', sigOf(B, [15, 10, 25, 20, 10], 0, 1), 'recto');
  // Nouvelle clé du modèle A : autres coupes, tournée de 25°, photo à 80 %.
  const m1 = await base.match(sigOf(A, [25, 10, 20, 12, 22, 15], 25, 0.8));
  assert.equal(m1[0].reference, 'AB12', JSON.stringify(m1));
  assert.ok(m1[0].score > m1[1].score + 10, `écart de ressemblance ${m1[0].score} / ${m1[1].score}`);
  assert.ok(m1[0].score >= 80, `ressemblance ${m1[0].score}`);
  // Modèle B, tourné de −40°, photo à 120 %.
  const m2 = await base.match(sigOf(B, [20, 20, 10, 15, 25], -40, 1.2));
  assert.ok(m2[0].score >= 80, `ressemblance ${m2[0].score}`);
  assert.equal(m2[0].reference, 'XY99', JSON.stringify(m2));
  // Persistance : une nouvelle instance relit le fichier.
  const again = await new BlankBase().list();
  assert.deepEqual(again.map((e) => e.reference).sort(), ['AB12', 'XY99']);
  delete process.env.BLANKS_DB;
});
