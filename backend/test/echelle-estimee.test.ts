import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EchelleQuery, EchelleSaisie, TYPIQUE, ZOOM_FEATURES, coteAttendue, estimerEchelle, plausible, poids, zoomFeatures } from '../src/analysis/mesure/echelle-estimee';
import { PerceptronBank } from '../src/analysis/apprentissage/perceptrons';

const cle = (longueurPx: number, largeurPx: number | null, cleType: 'taillee' | 'ebauche' | null = 'taillee'): EchelleQuery => ({ cleType, nbProfils: 1, longueurPx, largeurPx, photoW: 1200, photoH: 900 });
const saisie = (q: EchelleQuery, longueurMm: number | null, largeurMm: number | null): EchelleSaisie => ({ ...q, longueurMm, largeurMm });

test('échelle estimée : sans aucune échelle saisie, cotes typiques et incertitude annoncée', () => {
  const e = estimerEchelle([], cle(400, 133));
  assert.ok(e);
  assert.equal(e!.source, 'typique');
  assert.equal(e!.echantillons, 0);
  // X seul donnerait 28,5 / 400 ; Y seul 9,5 / 133 : la même échelle à 1 % près, donc ≈ 0,071 mm/px.
  assert.ok(Math.abs(e!.mmPerPx - TYPIQUE.longueurMm / 400) < 0.002, String(e!.mmPerPx));
  assert.ok(e!.incertitudePct >= 12 && e!.incertitudePct <= 20, String(e!.incertitudePct));
  assert.equal(estimerEchelle([], { ...cle(0, 100) }), null);
});

test('échelle estimée : le zoom change la conversion mm/px, pas les cotes estimées en mm', () => {
  const petit = estimerEchelle([], cle(300, 100))!;
  const grand = estimerEchelle([], cle(900, 300))!;
  assert.ok(Math.abs(petit.mmPerPx / grand.mmPerPx - 3) < 0.01, 'clé 3 fois plus grande dans la photo → 3 fois moins de mm par px');
  assert.ok(Math.abs(petit.longueurMm - grand.longueurMm) < 0.05);
});

test('échelle estimée : les échelles saisies sur des clés ressemblantes déplacent l’estimation et réduisent l’incertitude', () => {
  // Trois clés de mêmes proportions (0,375) saisies à 28,6 mm × 11 mm, à des zooms différents.
  const base = [saisie(cle(335, 126), 28.4, 11), saisie(cle(369, 142), 28.8, 11.05), saisie(cle(338, 130), 28.7, 11.04)];
  const e = estimerEchelle(base, cle(600, 225))!;
  assert.equal(e.source, 'apprise');
  assert.equal(e.echantillons, 3);
  assert.ok(Math.abs(e.longueurMm - 28.6) < 0.6, `longueur ${e.longueurMm}`);
  assert.ok(Math.abs((e.largeurMm ?? 0) - 10.8) < 0.5, `largeur ${e.largeurMm}`);
  assert.ok(e.incertitudePct <= 8, `incertitude ${e.incertitudePct}`);
  assert.ok(e.incertitudePct < estimerEchelle([], cle(600, 225))!.incertitudePct);
  // Une clé aux proportions très différentes (0,22) n'est presque pas influencée par ces saisies.
  const autre = estimerEchelle(base, cle(600, 132))!;
  assert.equal(autre.echantillons, 0);
  assert.equal(autre.source, 'typique');
});

test('échelle estimée : pondération par proportions, type de clé et nombre de profils', () => {
  const q = cle(400, 150);
  assert.equal(poids(saisie(cle(800, 300), 28, 11), q), 1);
  assert.ok(poids(saisie(cle(800, 300, 'ebauche'), 28, 11), q) === 0.6);
  assert.ok(poids(saisie({ ...cle(800, 300), nbProfils: 2 }, 28, 11), q) === 0.7);
  assert.ok(poids(saisie(cle(800, 380), 28, 11), q) < 0.05, 'proportions éloignées');
  assert.equal(poids(saisie(cle(800, null), 28, null), q), 0.5, 'proportions inconnues');
});

test('échelle estimée : saisies invraisemblables ignorées, un seul axe saisi suffit', () => {
  assert.equal(plausible('x', 28.5), true);
  assert.equal(plausible('x', 2.8), false);
  assert.equal(plausible('y', 110), false);
  const fausse = estimerEchelle([saisie(cle(400, 150), 2.8, 110)], cle(400, 150))!;
  assert.equal(fausse.echantillons, 0);
  const xSeul = estimerEchelle([saisie(cle(400, 150), 32, null), saisie(cle(410, 152), 32.4, null)], cle(400, 150))!;
  assert.equal(xSeul.echantillons, 2);
  assert.ok(xSeul.longueurMm > 29.5, `X saisi tire la longueur vers 32 mm (${xSeul.longueurMm})`);
  // Clé sans largeur mesurée : l'échelle vient de X seul.
  const sansY = estimerEchelle([], cle(400, null))!;
  assert.equal(sansY.largeurMm, null);
  assert.equal(sansY.ecartXYPct, null);
});

test('échelle estimée : entrées « zoom » des perceptrons et correction appliquée', () => {
  const x = zoomFeatures(cle(600, 200));
  assert.equal(x.length, ZOOM_FEATURES.length);
  assert.deepEqual(x.slice(0, 2), [1, 0]);
  assert.ok(Math.abs(x[2] - 0.3333) < 0.001);
  assert.ok(x.every((v) => v >= 0 && v <= 1));
  assert.equal(zoomFeatures({ ...cle(600, 200, 'ebauche'), nbProfils: 2, photoW: null, photoH: null })[1], 1);
  // + 10 % sur la longueur et la hauteur → + 10 % sur l'échelle.
  const sans = estimerEchelle([], cle(400, 133))!;
  const avec = estimerEchelle([], cle(400, 133), { longueur: Math.log(1.1), hauteur: Math.log(1.1) })!;
  assert.ok(Math.abs(avec.mmPerPx / sans.mmPerPx - 1.1) < 0.002);
});

test('échelle estimée : le perceptron de l’axe apprend l’écart à la cote attendue', () => {
  const bank = new PerceptronBank();
  const q = cle(500, 180);
  const attendu = coteAttendue([], q, 'x');
  assert.ok(Math.abs(attendu - TYPIQUE.longueurMm) < 1e-9);
  const cible = Math.log(31 / attendu);
  assert.equal(bank.predict('echelle-estimee', 'longueur', zoomFeatures(q)), 0);
  for (let i = 0; i < 12; i++) bank.train('echelle-estimee', 'longueur', zoomFeatures(q), cible, 'test');
  const p = bank.predict('echelle-estimee', 'longueur', zoomFeatures(q));
  assert.ok(Math.abs(p - cible) < 0.01, `sortie ${p}, cible ${cible}`);
  assert.equal(bank.updates('echelle-estimee', 'longueur'), 12);
  assert.equal(bank.updates('echelle-estimee', 'hauteur'), 0);
});
