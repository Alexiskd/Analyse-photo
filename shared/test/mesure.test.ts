import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidatSuivant, choisirCreux, dents, detecterCreux, minimumsLocaux } from '../mesure/creux';
import { ECHELLE_VIDE, estimerEchelle, facteurs, millieme, mmParPx, proposerCote, pxVersMm } from '../mesure/echelle';
import { appliquerModele, lireModele, mettreAJourModele } from '../mesure/modele';
import { ajouterCreux, deplacerCreux, mesurer, placementInitial, recalculerCreux, retirerCreux } from '../mesure/placement';
import { typeCle } from '../mesure/type-cle';
import { MODELE_NEUTRE, type Echelle, type Placement, type ProfilCle } from '../types';

// ───────────── Conversion px → mm ─────────────

test('px → mm : une cote réelle posée sur une distance en pixels', () => {
  assert.equal(mmParPx(25, 500), 0.05);
  assert.equal(mmParPx(25, -500), 0.05, 'la distance est prise en valeur absolue');
  assert.equal(pxVersMm(100, 0.05), 5);
  assert.equal(pxVersMm(548, mmParPx(27.4, 548)), 27.4);
});

test('px → mm : pas d’échelle, pas de millimètres', () => {
  assert.equal(mmParPx(null, 500), null);
  assert.equal(mmParPx(0, 500), null);
  assert.equal(mmParPx(27.4, 0), null);
  assert.equal(pxVersMm(100, null), null);
});

test('px → mm : arrondi au millième', () => {
  assert.equal(millieme(1.23456), 1.235);
  assert.equal(pxVersMm(123, 8.3 / 211), 4.838);
});

test('px → mm : X sur butée → pointe, Y sur côté bas → côté haut de lame', () => {
  const p = placementInitial({ butee: 100, pointe: 600, basLame: 300, hautLame: 100 });
  const f = facteurs(p, { xMm: 25, yMm: 8, sourceX: 'reference', sourceY: 'reference' });
  assert.equal(f.x, 0.05);
  assert.equal(f.y, 0.04);
});

test('échelle : une valeur saisie est figée', () => {
  let e: Echelle = proposerCote(ECHELLE_VIDE, 'x', 27.4, 'saisie');
  e = proposerCote(e, 'x', 30, 'reference');
  e = proposerCote(e, 'x', 31, 'estimee');
  assert.deepEqual([e.xMm, e.sourceX], [27.4, 'saisie']);
  e = proposerCote(e, 'x', 28, 'saisie');
  assert.equal(e.xMm, 28, 'seule une nouvelle saisie la remplace');
});

test('échelle : la référence remplace une estimation, pas l’inverse', () => {
  let e = proposerCote(ECHELLE_VIDE, 'y', 8, 'estimee');
  e = proposerCote(e, 'y', 8.3, 'reference');
  assert.deepEqual([e.yMm, e.sourceY], [8.3, 'reference']);
  e = proposerCote(e, 'y', 7, 'estimee');
  assert.equal(e.yMm, 8.3);
  e = proposerCote(e, 'y', null, 'saisie');
  assert.deepEqual([e.yMm, e.sourceY], [null, 'aucune'], 'champ vidé : la cote redevient libre');
});

// ───────────── Détection des creux ─────────────

/** Profil d'une lame de hauteur h avec des creux en V (centre, profondeur, demi-largeur). */
function lame(longueur: number, h: number, creux: Array<[number, number, number]>): number[] {
  return Array.from({ length: longueur }, (_, x) => {
    let v = h;
    for (const [c, prof, demi] of creux) v = Math.min(v, h - prof * Math.max(0, 1 - Math.abs(x - c) / demi));
    return v;
  });
}

test('creux : minimums locaux du profil, de la butée vers la pointe', () => {
  const profil = lame(300, 100, [[60, 30, 20], [140, 50, 20], [220, 20, 20]]);
  const creux = detecterCreux(profil, { hauteurLame: 100 });
  assert.deepEqual(creux.map((c) => c.index), [60, 140, 220]);
  assert.ok(Math.abs(creux[1].hauteur - 50) < 4, 'hauteur de matière au fond du creux (profil lissé)');
});

test('creux : un plateau compte pour un seul creux, placé en son milieu', () => {
  const m = minimumsLocaux([10, 10, 4, 4, 4, 4, 4, 10, 10]);
  assert.equal(m.length, 1);
  assert.equal(m[0].index, 4);
  assert.equal(m[0].proeminence, 6);
});

test('creux : le biseau de la pointe n’est pas un creux', () => {
  const profil = lame(300, 100, [[100, 40, 20]]).map((v, x) => (x > 260 ? v - (x - 260) * 2 : v));
  assert.deepEqual(detecterCreux(profil, { hauteurLame: 100 }).map((c) => c.index), [100]);
});

test('creux : le bruit sous le seuil est ignoré', () => {
  const profil = lame(300, 100, [[100, 40, 20], [200, 2, 6]]);
  assert.equal(detecterCreux(profil, { hauteurLame: 100 }).length, 1);
});

test('creux : avec N donné, l’app garde les N meilleurs', () => {
  const profil = lame(400, 100, [[60, 30, 15], [140, 50, 15], [220, 12, 15], [300, 40, 15]]);
  const tous = minimumsLocaux(profil);
  assert.deepEqual(choisirCreux(tous, { hauteurLame: 100, nombre: 2 }).map((c) => c.index), [140, 300]);
  assert.deepEqual(choisirCreux(tous, { hauteurLame: 100, nombre: 3 }).map((c) => c.index), [60, 140, 300]);
  assert.equal(choisirCreux(tous, { hauteurLame: 100, nombre: 9 }).length, 4, 'pas de creux inventé');
  assert.equal(choisirCreux(tous, { hauteurLame: 100, nombre: 0 }).length, 0);
});

test('creux : le seuil appris par le modèle resserre ou relâche la détection', () => {
  const profil = lame(300, 100, [[100, 40, 20], [200, 7, 10]]);
  assert.equal(detecterCreux(profil, { hauteurLame: 100, seuil: 1 }).length, 2);
  assert.equal(detecterCreux(profil, { hauteurLame: 100, seuil: 2 }).length, 1);
});

test('creux : deux minimums trop proches ne font qu’un creux', () => {
  const profil = lame(300, 100, [[100, 40, 12], [112, 38, 12], [220, 30, 12]]);
  const creux = choisirCreux(minimumsLocaux(profil), { hauteurLame: 100, ecartMin: 20 });
  assert.deepEqual(creux.map((c) => c.index), [100, 220]);
});

test('creux : candidat suivant et sommets des dents', () => {
  const profil = lame(400, 100, [[60, 30, 15], [140, 50, 15], [300, 40, 15]]);
  const tous = minimumsLocaux(profil);
  assert.equal(candidatSuivant(tous, [140, 300], 10)?.index, 60);
  assert.equal(candidatSuivant(tous, [60, 140, 300], 10), null);
  const d = dents(profil, [60, 140, 300]);
  assert.equal(d.length, 2);
  assert.ok(profil[d[0]] === 100 && profil[d[1]] === 100);
});

// ───────────── Règle ébauche / clé taillée ─────────────

test('règle : 0 ou 1 creux = ébauche, 2 creux ou plus = clé taillée', () => {
  assert.equal(typeCle(0), 'ebauche');
  assert.equal(typeCle(1), 'ebauche', 'la butée peut compter pour un creux');
  assert.equal(typeCle(2), 'taillee');
  assert.equal(typeCle(7), 'taillee');
});

// ───────────── Placement ─────────────

/** Clé redressée de synthèse : dos à y = 300, haut de lame à y = 200, cran en x = 100, pointe en x = 500. */
function cle(creux: Array<[number, number, number]>): { profil: ProfilCle; placement: Placement } {
  const h = lame(400, 100, creux.map(([c, p, d]) => [c - 100, p, d] as [number, number, number]));
  const haut = Array.from({ length: 520 }, (_, x) => (x < 100 ? 150 : x <= 499 ? 300 - h[x - 100] : NaN));
  const bas = Array.from({ length: 520 }, (_, x) => (x <= 499 ? 300 : NaN));
  return { profil: { haut, bas }, placement: placementInitial({ butee: 100, pointe: 499, basLame: 300, hautLame: 200 }) };
}

test('placement : profondeur du fond du creux au côté bas de la lame, en mm au millième', () => {
  const { profil, placement } = cle([[180, 30, 18], [260, 50, 18], [340, 20, 18]]);
  const p = recalculerCreux(profil, placement, { seuil: 1, nombre: null });
  const mesures = mesurer(p, { xMm: 39.9, yMm: 8, sourceX: 'reference', sourceY: 'reference' });
  assert.equal(mesures.length, 3);
  // 100 px de lame = 8 mm → 0,08 mm/px ; fonds à 70, 50 et 80 px du dos.
  assert.deepEqual(mesures.map((m) => m.profondeurMm), [5.6, 4, 6.4]);
  assert.deepEqual(mesures.map((m) => m.rang), [1, 2, 3]);
  assert.equal(mesures[0].xMm, 8);
  assert.equal(mesurer(p, ECHELLE_VIDE)[0].profondeurMm, null, 'sans échelle, pas de mm');
});

test('placement : un repère déplacé à la main n’est plus jamais recalculé', () => {
  const { profil, placement } = cle([[180, 30, 18], [260, 50, 18], [340, 20, 18]]);
  let p = recalculerCreux(profil, placement, { seuil: 1, nombre: null });
  const id = p.creux[1].id;
  p = deplacerCreux(profil, p, id, 250);
  assert.ok(p.creuxFiges);
  const apres = recalculerCreux(profil, p, { seuil: 1, nombre: null });
  assert.deepEqual(apres, p, 'liste figée : le recalcul automatique ne touche à rien');
  // Recalcul demandé (nouveau nombre de creux) : le repère manuel reste où il est.
  const force = recalculerCreux(profil, p, { seuil: 1, nombre: 2 }, { force: true });
  const garde = force.creux.find((c) => c.id === id);
  assert.equal(garde?.x, 250);
  assert.equal(force.creux.length, 2);
});

test('placement : le pied du repère reste collé sur « Côté bas lame »', () => {
  const { profil, placement } = cle([[260, 50, 18]]);
  let p = recalculerCreux(profil, placement, { seuil: 1, nombre: null });
  const avant = mesurer(p, ECHELLE_VIDE)[0].profondeurPx;
  p = { ...p, basLame: { valeur: 310, manuel: true } };
  assert.equal(mesurer(p, ECHELLE_VIDE)[0].profondeurPx, avant + 10, 'la barre descend de 10 px, la profondeur gagne 10 px');
  // Fond posé à la main : seul le haut du repère bouge.
  p = deplacerCreux(profil, p, p.creux[0].id, p.creux[0].x, 270);
  assert.equal(mesurer(p, ECHELLE_VIDE)[0].profondeurPx, 40);
});

test('placement : boutons ajouter et retirer un repère', () => {
  const { profil, placement } = cle([[180, 30, 18], [260, 50, 18], [340, 20, 18]]);
  let p = recalculerCreux(profil, placement, { seuil: 1, nombre: 2 });
  assert.deepEqual(p.creux.map((c) => Math.round(c.x)), [180, 260]);
  p = ajouterCreux(profil, p, 'haut');
  assert.deepEqual(p.creux.map((c) => Math.round(c.x)), [180, 260, 340], 'le meilleur minimum libre est ajouté');
  p = ajouterCreux(profil, p, 'haut');
  assert.equal(p.creux.length, 4, 'plus de minimum : repère posé dans le plus grand vide');
  p = retirerCreux(profil, p, 'haut', p.creux[0].id);
  assert.equal(p.creux.length, 3);
});

test('placement : double profil, un jeu de repères par bord', () => {
  const { profil, placement } = cle([[180, 30, 18], [260, 50, 18]]);
  // Bord bas taillé lui aussi : un creux de 25 px en x = 300.
  profil.bas = profil.bas.map((v, x) => (Number.isFinite(v) ? v - 25 * Math.max(0, 1 - Math.abs(x - 300) / 18) : v));
  const p = recalculerCreux(profil, { ...placement, doubleProfil: true }, { seuil: 1, nombre: null });
  const m = mesurer(p, { xMm: null, yMm: 10, sourceX: 'aucune', sourceY: 'saisie' });
  assert.deepEqual(m.map((c) => [c.profil, c.rang]), [['haut', 1], ['haut', 2], ['bas', 1]]);
  assert.equal(m[2].profondeurMm, 7.5, 'profil bas : du fond du creux au côté haut de la lame');
  assert.equal(mesurer({ ...p, doubleProfil: false }, ECHELLE_VIDE).length, 2);
});

test('placement : activer le double profil ne touche pas au profil haut', () => {
  const { profil, placement } = cle([[180, 30, 18], [260, 50, 18]]);
  profil.bas = profil.bas.map((v, x) => (Number.isFinite(v) ? v - 25 * Math.max(0, 1 - Math.abs(x - 300) / 18) : v));
  let p = recalculerCreux(profil, placement, { seuil: 1, nombre: null });
  p = retirerCreux(profil, p, 'haut', p.creux[0].id);
  p = recalculerCreux(profil, { ...p, doubleProfil: true }, { seuil: 1, nombre: null }, { force: true, seulement: 'bas' });
  assert.deepEqual(p.creux.map((c) => c.profil), ['haut', 'bas'], 'le repère retiré du profil haut ne revient pas');
});

test('échelle estimée : la référence du catalogue dont les proportions collent à la lame', () => {
  const catalogue = [
    { reference: 'CA2', xMm: 27.4, yMm: 8.3 },
    { reference: 'JM1R', xMm: 30, yMm: 6.2 },
    { reference: 'SANS', xMm: null, yMm: 8 },
  ];
  assert.equal(estimerEchelle(548, 166, catalogue)?.reference, 'CA2');
  assert.equal(estimerEchelle(600, 124, catalogue)?.reference, 'JM1R');
  assert.equal(estimerEchelle(500, 250, catalogue), null, 'aucune référence assez proche : pas d’estimation');
  assert.equal(estimerEchelle(548, 166, []), null);
});

// ───────────── Modèle ─────────────

test('modèle : une validation rapproche les repères automatiques des corrections', () => {
  const auto = placementInitial({ butee: 100, pointe: 500, basLame: 300, hautLame: 200 });
  const valide: Placement = { ...auto, butee: { valeur: 108, manuel: true } };
  const m1 = mettreAJourModele(MODELE_NEUTRE, auto, valide);
  assert.equal(m1.validations, 1);
  assert.ok(Math.abs(m1.butee - 0.02) < 1e-9, 'premier écart pris en entier : 8 px sur 400');
  assert.equal(m1.pointe, 0);
  const r = appliquerModele({ butee: 100, pointe: 500, basLame: 300, hautLame: 200 }, m1);
  assert.equal(r.butee, 108);
  const m2 = mettreAJourModele(m1, auto, auto);
  assert.ok(Math.abs(m2.butee - 0.02) < 1e-9, 'une validation sans correction confirme le réglage');
});

test('modèle : creux retirés → seuil plus strict, creux ajoutés → seuil plus souple', () => {
  const { profil, placement } = cle([[180, 30, 18], [260, 50, 18], [340, 20, 18]]);
  const auto = recalculerCreux(profil, placement, { seuil: 1, nombre: null });
  const moins = retirerCreux(profil, auto, 'haut');
  assert.ok(mettreAJourModele(MODELE_NEUTRE, auto, moins).seuilCreux > 1);
  const plus = ajouterCreux(profil, auto, 'haut');
  assert.ok(mettreAJourModele(MODELE_NEUTRE, auto, plus).seuilCreux < 1);
});

test('modèle : valeurs bornées et relecture tolérante', () => {
  const auto = placementInitial({ butee: 100, pointe: 500, basLame: 300, hautLame: 200 });
  const loin: Placement = { ...auto, butee: { valeur: 400, manuel: true } };
  assert.equal(mettreAJourModele(MODELE_NEUTRE, auto, loin).butee, 0.15);
  assert.deepEqual(lireModele(null), MODELE_NEUTRE);
  assert.deepEqual(lireModele({ butee: 'x', seuilCreux: 99, validations: 3.2 }), { ...MODELE_NEUTRE, seuilCreux: 2.5, validations: 3 });
});
