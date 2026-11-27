import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CRAN_SOUS_OUTILS, ProfilCran, affinerCran, cranSousOutils, scoreSousOutils } from '../src/analysis/mesure/cran-sous-outils';
import { PerceptronBank } from '../src/analysis/apprentissage/perceptrons';

/**
 * Profil de synthèse (400 colonnes, lame haute de 40) : tête jusqu'à `cran`, puis lame. Options : col (zone plus haute
 * que la lame entre la tête et le cran), dents taillées, face du cran en pente, épaulement du bas.
 */
function profil(o: { cran?: number; col?: number; dents?: boolean; pente?: number; bas?: boolean } = {}): ProfilCran & { cran: number } {
  const nb = 400, top = 40, cran = o.cran ?? 160;
  const hi = new Float64Array(nb), lo = new Float64Array(nb);
  for (let k = 0; k < nb; k++) {
    let h = top;
    if (o.col !== undefined && k < o.col) h = 95;
    else if (k < cran) h = o.col !== undefined ? 58 : 95;
    else if (o.pente && k < cran + o.pente) h = top + ((o.col !== undefined ? 18 : 55) * (cran + o.pente - k)) / o.pente;
    else if (o.dents && k > cran + 30 && k < 370) h = top - 14 * Math.abs(Math.sin((k - cran) / 9));
    hi[k] = h;
    lo[k] = o.bas !== false && k < (o.col ?? cran) ? -30 : 0;
  }
  return { hi, lo, nb, top, H: 40, regle: cran, cran };
}

test('sous-outils du cran : dix notes entre 0 et 1, note d’ensemble haute sur un vrai cran', () => {
  const p = profil();
  const v = cranSousOutils(p, p.cran);
  assert.equal(v.length, 10);
  assert.equal(CRAN_SOUS_OUTILS.length, 10);
  assert.ok(v.every((x) => x >= 0 && x <= 1), v.join(' '));
  assert.ok(v.every((x) => x >= 0.9), `vrai cran, face verticale, double épaulement : ${v.join(' ')}`);
  assert.ok(scoreSousOutils(v) >= 0.95);
  assert.equal(scoreSousOutils(new Array(10).fill(0)), 0);
});

test('sous-outils du cran : une dent n’a ni plateau, ni largeur de tête, ni épaulement du bas', () => {
  const p = profil({ dents: true });
  // Sommet d'une dent : la marche descend vers la pointe, mais rien n'est au-dessus de la lame côté tête.
  let k = p.cran + 60;
  while (p.hi[k - 1] - p.hi[k] < 1.5) k++;
  const dent = cranSousOutils({ ...p, regle: p.cran }, k);
  const cran = cranSousOutils(p, p.cran);
  assert.equal(dent[1], 0, 'pas de plateau de tête');
  assert.equal(dent[2], 0, 'loin de la fin de tête');
  assert.ok(dent[0] <= 0.3, 'pas d’épaulement du bas aligné');
  assert.equal(dent[8], 0, 'pas la marche de la règle');
  assert.ok(scoreSousOutils(cran) - scoreSousOutils(dent) >= 0.4, `cran ${scoreSousOutils(cran)} / dent ${scoreSousOutils(dent)}`);
});

test('sous-outils du cran : clé à col — la jonction tête / col est moins bien notée que le vrai cran', () => {
  const p = profil({ col: 110, cran: 170 });
  const jonction = cranSousOutils(p, 110);
  const cran = cranSousOutils(p, 170);
  assert.ok(jonction[5] < 0.3, `le col dépasse la lame après la jonction (${jonction[5]})`);
  assert.ok(cran[5] >= 0.9, `rien ne dépasse après le cran (${cran[5]})`);
  assert.ok(scoreSousOutils(cran) > scoreSousOutils(jonction) + 0.15, `cran ${scoreSousOutils(cran)} / jonction ${scoreSousOutils(jonction)}`);
});

test('sous-outils du cran : face en pente moins bien notée (angle, netteté) qu’une face verticale', () => {
  const droit = cranSousOutils(profil(), 160);
  const p = profil({ pente: 24 });
  const pente = cranSousOutils(p, p.cran + 12);
  assert.ok(pente[3] < droit[3] - 0.4, `angle ${pente[3]} / ${droit[3]}`);
  assert.ok(pente[9] < droit[9] - 0.4, `netteté ${pente[9]} / ${droit[9]}`);
});

test('positionnement fin : pied de la face, interpolé ; inchangé sans face nette ou hors de portée', () => {
  // Face verticale : le pied est la colonne du cran (à 0,1 colonne près).
  const p = profil();
  assert.ok(Math.abs(affinerCran(p, p.cran) - p.cran) <= 0.11, String(affinerCran(p, p.cran)));
  // Départ 3 colonnes trop tôt ou trop tard : ramené au pied.
  assert.ok(Math.abs(affinerCran(p, p.cran - 3) - p.cran) <= 0.11);
  assert.ok(Math.abs(affinerCran(p, p.cran + 3) - p.cran) <= 0.11);
  // Face en pente sur 8 colonnes, départ au milieu : avancé vers le pied (où le haut rejoint la lame).
  const q = profil({ pente: 8 });
  const fin = affinerCran(q, q.cran + 4);
  assert.ok(fin > q.cran + 6 && fin <= q.cran + 8, String(fin));
  assert.notEqual(fin, Math.round(fin), 'position interpolée entre deux colonnes');
  // Lame plate (aucune marche) : rien ne bouge.
  assert.equal(affinerCran(p, 300), 300);
  // Cran trop loin (plus de 1,2 % de la longueur) : hors de portée, inchangé.
  assert.equal(affinerCran(p, p.cran + 12), p.cran + 12);
});

test('perceptron « cran/sous-outils » : neutre avant apprentissage, apprend à séparer cran et dent', () => {
  const bank = new PerceptronBank();
  const p = profil({ dents: true });
  let k = p.cran + 60;
  while (p.hi[k - 1] - p.hi[k] < 1.5) k++;
  const cran = cranSousOutils(p, p.cran), dent = cranSousOutils(p, k);
  assert.equal(bank.predict('cran', 'sous-outils', cran), 0.5);
  for (let i = 0; i < 40; i++) {
    bank.train('cran', 'sous-outils', cran, 1, 'test');
    bank.train('cran', 'sous-outils', dent, 0, 'test');
  }
  assert.ok(bank.predict('cran', 'sous-outils', cran) > 0.75);
  assert.ok(bank.predict('cran', 'sous-outils', dent) < 0.3);
});
