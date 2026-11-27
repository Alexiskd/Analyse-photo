import { test } from 'node:test';
import assert from 'node:assert/strict';
import { echantillonsClasse, entrainer, perte, reentrainerPerceptron, validationCroisee } from '../src/analysis/apprentissage/reentrainement';
import { PerceptronBank, etendre, etiquettesEtendues, tailleEtendue } from '../src/analysis/apprentissage/perceptrons';
import { capaciteStockage, paliersStockage } from '../src/analysis/apprentissage/stockage';

/** Générateur pseudo-aléatoire déterministe. */
function alea(seed = 11) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

test('réentraînement : exemples « oui / non » tirés des descripteurs et des réponses du formulaire', () => {
  const d = { photo: [0.5, 0.1, 0.2, 1], cle: [0.5, 0.1, 0.2, 1, 0.4, 0.3, 0.2, 0, 0.8], marche: [0.5, 1, 0, 0.3, 0.1, 0.4], type: [1, 2, 3], creuxListe: [[0.1, 0.2, 0.9], [0.3, 0.1, 0.2], [0.2, 0.2, 0.7]], cran10: new Array(10).fill(0.5) };
  const e = echantillonsClasse(d, { butee: 'trop-tete', cleTypeReel: 'taillee', creuxReel: 2, nettete: 'legere', ombre: 'ok' });
  const de = (k: string) => e.filter((x) => `${x.outil}/${x.nom}` === k);
  assert.equal(de('butee/fiabilite')[0].y, 0);
  assert.equal(de('cran/est-cran')[0].y, 0);
  assert.equal(de('cran/sous-outils')[0].y, 0);
  assert.equal(de('type/taillee')[0].y, 1);
  assert.equal(de('photo/nettete')[0].y, 0.4);
  assert.deepEqual(de('detourage/ombre-restee').map((x) => x.y), [0]);
  // 3 creux trouvés, 2 réels : le plus faible score (0,2) est faux, les deux autres vrais ; le score n'est pas une entrée.
  assert.deepEqual(de('creux/fiabilite').map((x) => x.y), [1, 0, 1]);
  assert.deepEqual(de('creux/fiabilite')[0].x, [0.1, 0.2]);
  // Descripteur absent : pas d'exemple.
  assert.equal(echantillonsClasse({ photo: [1, 2, 3, 4] }, { butee: 'ok', doubleProfil: 'oui' }).length, 0);
});

test('réentraînement : le modèle réentraîné remplace un modèle en service moins bon, pas un modèle déjà bon', () => {
  const r = alea();
  // Vraie règle : oui quand x0 > 0,5.
  const samples = Array.from({ length: 60 }, () => {
    const x = [r(), r(), r()];
    return { x, y: x[0] > 0.5 ? 1 : 0 };
  });
  const neutre = reentrainerPerceptron(samples, 3, { poids: [0, 0, 0], biais: 0 });
  assert.equal(neutre.decision, 'simple');
  assert.ok(Math.abs(neutre.perteAvant - 0.6931) < 0.001, 'modèle neutre : pile ou face');
  assert.ok(neutre.perteApres < 0.45, `perte ${neutre.perteApres}`);
  assert.ok(neutre.modele!.poids[0] > 2 * Math.abs(neutre.modele!.poids[1]), 'le poids de x0 domine');
  // Modèle en service déjà excellent : gardé.
  const bon = reentrainerPerceptron(samples, 3, { poids: [40, 0, 0], biais: -20 });
  assert.equal(bon.decision, 'garde');
  assert.equal(bon.modele, null);
  // Trop peu d'exemples : rien ne change.
  assert.equal(reentrainerPerceptron(samples.slice(0, 5), 3, { poids: [0, 0, 0], biais: 0 }).decision, 'garde');
});

test('réentraînement : la taille du modèle n’augmente que si l’étendu calibre mieux sur des scans non vus', () => {
  const r = alea(5);
  // Règle qu'un modèle simple ne peut pas apprendre : oui quand x0 et x1 sont du même côté de 0,5 (produit).
  const produit = Array.from({ length: 120 }, () => {
    const x = [r(), r()];
    return { x, y: (x[0] - 0.5) * (x[1] - 0.5) > 0 ? 1 : 0 };
  });
  const v = reentrainerPerceptron(produit, 2, { poids: [0, 0], biais: 0 });
  assert.equal(v.decision, 'etendu', `simple ${v.perteSimple}, étendu ${v.perteEtendu}`);
  assert.equal(v.modele!.poids.length, tailleEtendue(2));
  assert.ok(v.perteEtendu! < v.perteSimple! - 0.02);
  // Règle simple : l'étendu n'apporte rien de net, le modèle reste simple.
  const lineaire = Array.from({ length: 120 }, () => {
    const x = [r(), r()];
    return { x, y: x[0] > 0.5 ? 1 : 0 };
  });
  assert.equal(reentrainerPerceptron(lineaire, 2, { poids: [0, 0], biais: 0 }).decision, 'simple');
  // Moins de 40 exemples : l'étendu n'est même pas essayé.
  assert.equal(reentrainerPerceptron(produit.slice(0, 30), 2, { poids: [0, 0], biais: 0 }).perteEtendu, null);
});

test('réentraînement : outils — perte, entraînement, validation croisée', () => {
  const X = [[0], [0.1], [0.9], [1]], y = [0, 0, 1, 1];
  assert.ok(Math.abs(perte(X, y, { poids: [0], biais: 0 }) - Math.log(2)) < 1e-9);
  const m = entrainer(X, y, { l2: 0 });
  assert.ok(perte(X, y, m) < 0.3);
  assert.ok(validationCroisee([...X, ...X, ...X], [...y, ...y, ...y]).perte < 0.6);
  assert.deepEqual(entrainer([], []), { poids: [], biais: 0 });
});

test('banque de perceptrons : modèle étendu chargé, utilisé, entraîné en service et sauvegardé', () => {
  const bank = new PerceptronBank();
  const n = bank.nombreEntrees('type', 'taillee');
  assert.equal(bank.taille('type', 'taillee'), 'simple');
  const x = Array.from({ length: n }, (_, i) => (i % 3) / 3);
  // Poids étendus : seul le carré de la première entrée compte.
  const poids = new Array(tailleEtendue(n)).fill(0);
  poids[n] = 4;
  bank.remplacer('type', 'taillee', poids, -1);
  assert.equal(bank.taille('type', 'taillee'), 'etendu');
  assert.equal(etendre(x, n).length, tailleEtendue(n));
  const z = 4 * x[0] * x[0] - 1;
  assert.ok(Math.abs(bank.predict('type', 'taillee', x) - 1 / (1 + Math.exp(-z))) < 1e-9);
  // L'apprentissage en service continue sur le modèle étendu.
  const avant = bank.predict('type', 'taillee', [1, ...x.slice(1)]);
  for (let i = 0; i < 20; i++) bank.train('type', 'taillee', [1, ...x.slice(1)], 0, 'test');
  assert.ok(bank.predict('type', 'taillee', [1, ...x.slice(1)]) < avant);
  // Le tableau de bord nomme chaque poids : entrées, puis carrés et produits.
  const info = bank.list().find((p) => p.outil === 'type' && p.nom === 'taillee')!;
  assert.equal(info.taille, 'etendu');
  assert.equal(info.entrees.length, info.poids.length);
  assert.deepEqual(etiquettesEtendues(['a', 'b']), ['a', 'b', 'a²', 'a × b', 'b²']);
  // Sauvegarde et restauration gardent la taille.
  const autre = new PerceptronBank();
  assert.equal(autre.importState(bank.exportState()), 1);
  assert.equal(autre.taille('type', 'taillee'), 'etendu');
  assert.throws(() => bank.remplacer('type', 'taillee', [1, 2], 0), /taille de modèle/);
  // Remise à zéro : retour au modèle simple.
  bank.reset('type', 'taillee');
  assert.equal(bank.taille('type', 'taillee'), 'simple');
});

test('stockage : paliers dimensionnés sur la taille maximale de la base', () => {
  // 750 Mo : 3 000 photos complètes, 10 000 scans avec image.
  assert.deepEqual(paliersStockage(750), { originaux: 3000, apercus: 10000 });
  assert.deepEqual(paliersStockage(75), { originaux: 300, apercus: 1000 });
  // Les paliers tiennent dans la base, avec de la place pour les archives.
  const c = capaciteStockage(750, 3000, 10000, 100);
  assert.ok(c.scansMax > 25000 && c.scansMax < 40000, `scans max ${c.scansMax}`);
  assert.equal(c.scansRestants, c.scansMax - 100);
  // Base minuscule : jamais plus de photos complètes que la place ne le permet (42 Mo ÷ 70 Ko ≈ 614).
  const petit = capaciteStockage(50, 3000, 10000, 0);
  assert.ok(petit.scansMax >= 600 && petit.scansMax < 630, `scans max ${petit.scansMax}`);
  assert.equal(capaciteStockage(750, 3000, 10000, 1e6).scansRestants, 0);
});
