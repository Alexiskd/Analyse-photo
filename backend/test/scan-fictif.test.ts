import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOf } from './helpers';
import { keyFrame, segment } from '../src/analysis/mesure/segmentation';
import { autoKeyEnds } from '../src/analysis/mesure/key-ends';
import { N_ECH, type Gabarit } from '../src/analysis/mesure/gabarit';
import { reponsesFictives, scanFictif } from '../src/analysis/mesure/scan-fictif';

const g: Gabarit = {
  reference: 'TEST1',
  longueurMm: 30,
  largeurMm: 6,
  teteMm: 18,
  cranMm: 8,
  haut: Array.from({ length: N_ECH }, (_, j) => (j > N_ECH - 4 ? 6 - (j - (N_ECH - 4)) * 1.2 : 6)),
  bas: new Array(N_ECH).fill(0),
};

test('scan fictif : même graine → même photo ; vérité cohérente avec la photo', () => {
  const a = scanFictif(g, 7, { largeurPx: 640, hauteurPx: 480 });
  const b = scanFictif(g, 7, { largeurPx: 640, hauteurPx: 480 });
  assert.deepEqual(a.verite.butee, b.verite.butee);
  assert.equal(Buffer.compare(Buffer.from(a.rgb), Buffer.from(b.rgb)), 0);
  const v = a.verite;
  const k = v.versCle(v.butee);
  assert.ok(Math.abs(k[0]) < 1e-6 && Math.abs(k[1] - 6) < 1e-6);
  assert.ok(v.creux.length >= 4 && v.creux.length <= 6);
  for (const c of v.creux) assert.ok(c.profondeurMm > 0 && c.profondeurMm < 6);
});

test('scan fictif traité par le placement automatique ; réponses du formulaire tirées de la vérité', () => {
  for (const graine of [1, 2, 3]) {
    const s = scanFictif(g, graine, { largeurPx: 1200, hauteurPx: 900 });
    const seg = segment(maskOf(s.rgb, s.width, s.height), s.width, s.height);
    const f = keyFrame(seg);
    assert.ok(f, `clé introuvable (graine ${graine})`);
    const e = autoKeyEnds(seg, { frame: f });
    assert.ok(e);
    const r = reponsesFictives(s.verite, { butee: e.butee, pointe: e.tip }, s.verite.creux.length);
    const ec = r.ecartsMm as { butee: number; pointe: number };
    assert.ok(Math.abs(ec.pointe) < 1, `pointe à ${ec.pointe} mm (graine ${graine})`);
    assert.ok(['ok', 'trop-tete', 'trop-pointe'].includes(r.butee as string));
    assert.equal(r.creuxReel, s.verite.creux.length);
    assert.equal(r.reperes, 'ok');
  }
});
