import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DonneesMesurees, corrigerDonnees, facteurEchelle, fusionnerReponses, nouvellesReponses } from '../src/analysis/apprentissage/correction';
import { mesuresDuScan } from '../src/analysis/apprentissage/learning-store';

const mesure: DonneesMesurees = { cleType: 'ebauche', creux: 4, nbProfils: 1, marque: null, reference: null, mmPerPx: 0.085, profondeursMm: [7.5, 6.7, 7.5, 6.3] };

test('correction : type, creux, double profil et marque du formulaire remplacent la mesure, qui est gardée à côté', () => {
  const c = corrigerDonnees(mesure, { cleTypeReel: 'taillee', creuxReel: 5, doubleProfil: 'oui', marque: 'vachette' }, 1, '2026-11-27T15:00:00.000Z');
  assert.equal(c.cleType, 'taillee');
  assert.equal(c.creux, 5);
  assert.equal(c.nbProfils, 2);
  assert.equal(c.marque, 'VACHETTE');
  assert.deepEqual(c.corrections, ['type : ébauche → clé taillée', 'creux : 4 → 5', 'profils : 1 profil → double profil', 'marque : non mesuré → VACHETTE']);
  assert.deepEqual(c.mesure, mesure, 'mesure d’origine intacte');
  assert.equal(c.date, '2026-11-27T15:00:00.000Z');
  assert.deepEqual(c.profondeursMm, mesure.profondeursMm);
  assert.deepEqual(c.sourcesProfondeurs, ['mesure', 'mesure', 'mesure', 'mesure']);
});

test('correction : réponses qui confirment la mesure → rien n’est corrigé, les valeurs sont notées confirmées', () => {
  const c = corrigerDonnees(mesure, { cleTypeReel: 'ebauche', creuxReel: 4, doubleProfil: 'non', butee: 'ok', pointe: 'ok', axe: 'ok', echelle: 'ok', profondeurs: 'justes' });
  assert.deepEqual(c.corrections, []);
  assert.deepEqual(c.placements, []);
  assert.deepEqual(c.confirmes, ['type : ébauche', 'creux : 4', 'profils : 1 profil', 'échelle : juste', 'profondeurs : justes', 'cran de butée : juste', 'pointe : juste', 'axe X : juste']);
  assert.equal(c.facteurEchelle, 1);
});

test('correction : une ébauche déclarée n’a aucun creux ; « inconnu » ne corrige rien', () => {
  const taillee = { ...mesure, cleType: 'taillee' };
  const c = corrigerDonnees(taillee, { cleTypeReel: 'ebauche' });
  assert.equal(c.creux, 0);
  assert.deepEqual(c.corrections, ['type : clé taillée → ébauche', 'creux : 4 → 0']);
  const inconnu = corrigerDonnees(taillee, { cleTypeReel: 'inconnu' });
  assert.equal(inconnu.cleType, 'taillee');
  assert.deepEqual(inconnu.corrections, []);
});

test('correction : profondeurs réelles saisies et avis d’échelle (mesures trop petites de 3 %)', () => {
  assert.equal(facteurEchelle({ echelle: 'trop-petite', echelleEcart: '5' }), 1.05);
  assert.ok(Math.abs(facteurEchelle({ echelle: 'trop-grande' }) - 1 / 1.03) < 1e-12);
  assert.equal(facteurEchelle({ echelle: 'ok' }), 1);
  const c = corrigerDonnees(mesure, { echelle: 'trop-petite', echelleEcart: '3', profondeursReelles: [7.8, null, 7.2, null, 6.9] });
  assert.equal(c.facteurEchelle, 1.03);
  assert.equal(c.mmPerPx, 0.08755);
  // Saisie gardée telle quelle ; mesure sans saisie reprise avec l'échelle corrigée ; 5e creux ajouté par la saisie.
  assert.deepEqual(c.profondeursMm, [7.8, 6.9, 7.2, 6.49, 6.9]);
  assert.deepEqual(c.sourcesProfondeurs, ['saisie', 'echelle', 'saisie', 'echelle', 'saisie']);
  assert.match(c.corrections.join(' | '), /échelle : mesures trop petites de 3 % → × 1\.0300/);
  assert.match(c.corrections.join(' | '), /profondeurs : 3 valeurs réelles saisies \(écart max 0\.3 mm avec la mesure\)/);
});

test('correction : placements signalés faux gardés en clair (sans valeur de remplacement)', () => {
  const c = corrigerDonnees(mesure, { butee: 'trop-tete', buteeEcart: 'moyen', pointe: 'courte', axe: 'trop-bas', axeEcart: 'petit', orientation: 'miroir', reperes: 'manquants', positionCreux: 'vers-pointe', profondeurs: 'pas-assez' });
  assert.deepEqual(c.placements, [
    'profondeurs trop petites (sans valeur réelle saisie)',
    'cran de butée trop vers la tête, écart moyen',
    'pointe placée trop courte',
    'axe X trop bas, petit écart',
    'orientation : en miroir',
    'repères manquants',
    'repères décalés vers la pointe',
  ]);
  assert.deepEqual(c.corrections, []);
});

test('correction : plusieurs questionnaires sur le même scan — la réponse la plus récente l’emporte, les vides ne l’effacent pas', () => {
  const r = fusionnerReponses([{ cleTypeReel: 'ebauche', creuxReel: 0, marque: 'JMA' }, { cleTypeReel: 'taillee', creuxReel: 5, marque: '', priorites: [] }]);
  assert.equal(r.cleTypeReel, 'taillee');
  assert.equal(r.creuxReel, 5);
  assert.equal(r.marque, 'JMA');
  assert.equal(corrigerDonnees(mesure, r, 2).questionnaires, 2);
});

test('correction : mesures lues dans la photo et le placement enregistrés', () => {
  const m = mesuresDuScan(
    'taillee',
    3,
    { profil: { creux: 5, nbProfils: 2 }, marquage: { marque: 'SILCA', reference: 'UL050' } },
    { mmPerPx: 0.08, creux: [{ profondeurMm: 2.1 }, { profondeurMm: 3 }], profondeursReperesMm: [7.5, null, 6.25] },
  );
  assert.deepEqual(m, { cleType: 'taillee', creux: 5, nbProfils: 2, marque: 'SILCA', reference: 'UL050', mmPerPx: 0.08, profondeursMm: [7.5, null, 6.25] });
  // Sans profondeurs de repères : celles des creux ; sans placement : rien.
  assert.deepEqual(mesuresDuScan(null, 3, {}, { creux: [{ profondeurMm: 2.1 }] }).profondeursMm, [2.1]);
  assert.deepEqual(mesuresDuScan(null, 3, null, null), { cleType: null, creux: 3, nbProfils: null, marque: null, reference: null, mmPerPx: null, profondeursMm: [] });
});

test('questionnaires répétés d’un même scan : seules les réponses nouvelles sont apprises', () => {
  // Premier envoi : tout est appris.
  assert.deepEqual(nouvellesReponses({ creuxReel: 4, creuxDetectes: 6, reperes: 'trop' }, null).ignorees, []);
  // Même état renvoyé avec un déplacement de butée : l'état est écarté, le déplacement gardé.
  const deja = fusionnerReponses([{ creuxReel: 4, creuxDetectes: 6, reperes: 'trop' }]);
  const { a, ignorees } = nouvellesReponses({ creuxReel: 4, creuxDetectes: 6, reperes: 'trop', butee: 'trop-pointe' }, deja);
  assert.deepEqual(ignorees.sort(), ['creuxReel', 'reperes']);
  assert.equal(a.creuxReel, undefined);
  assert.equal(a.butee, 'trop-pointe');
  // Nombre réel changé (4 → 5) : seul l'écart à la réponse précédente compte (5 réels face aux 4 déjà appris).
  const b = nouvellesReponses({ creuxReel: 5, creuxDetectes: 6, reperes: 'manquants' }, deja).a;
  assert.equal(b.creuxReel, 5);
  assert.equal(b.creuxDetectes, 4);
});
