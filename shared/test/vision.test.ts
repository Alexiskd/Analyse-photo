import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mesurer, placementInitial, recalculerCreux } from '../mesure/placement';
import { typeCle } from '../mesure/type-cle';
import { analyser, CleIntrouvable } from '../vision/analyser';
import { detourer } from '../vision/detourage';
import type { ImageRGBA } from '../vision/image';

/**
 * Photo de synthèse : une clé grise (tête ronde percée, cran de butée, lame de 40 px de haut, creux en V) posée sur
 * un papier clair avec du grain, un dégradé d'éclairage et une ombre douce. `angle` en degrés ; `retournee` : dents
 * de l'autre côté. Repère de la clé : x le long de la lame (cran en x = 80, pointe en x = 330), dos en y = +20.
 */
function photo(angle: number, creux: Array<[number, number]>, retournee = false): ImageRGBA {
  const w = 640;
  const h = 520;
  const data = new Uint8ClampedArray(w * h * 4);
  const a = (angle * Math.PI) / 180;
  let graine = 12345;
  const alea = () => ((graine = (graine * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  const dansLaCle = (x: number, y: number): boolean => {
    if (retournee) y = -y;
    if (x * x + y * y <= 60 * 60) return (x + 20) * (x + 20) + y * y > 14 * 14;
    if (x >= 50 && x <= 80 && y >= -32 && y <= 20) return true;
    if (x > 80 && x <= 330 && y <= 20) {
      let haut = -20;
      for (const [c, prof] of creux) haut = Math.max(haut, -20 + prof * Math.max(0, 1 - Math.abs(x - c) / 16));
      // Biseau de la pointe.
      if (x > 310) haut = Math.max(haut, -20 + (x - 310));
      return y >= haut && y <= 20 - Math.max(0, x - 318);
    }
    return false;
  };
  for (let py = 0; py < h; py++)
    for (let px = 0; px < w; px++) {
      // La clé (de x = −60 à x = 330) tourne autour de son milieu, au centre de la photo.
      const dx = px - 320;
      const dy = py - 260;
      const x = Math.cos(a) * dx + Math.sin(a) * dy + 135;
      const y = -Math.sin(a) * dx + Math.cos(a) * dy;
      // Papier : dégradé d'éclairage + grain ; ombre douce décalée de la clé.
      let v = 225 - 0.04 * px + 6 * alea();
      let ombre = 0;
      for (let d = 1; d <= 14; d++) if (dansLaCle(x - d * 0.7, y - d * 0.7)) ombre++;
      v -= ombre * 1.2;
      if (dansLaCle(x, y)) v = 95 + 40 * Math.sin(y / 9) + 8 * alea();
      const o = (py * w + px) * 4;
      data[o] = data[o + 1] = data[o + 2] = v;
      data[o + 3] = 255;
    }
  return { largeur: w, hauteur: h, data };
}

const CREUX: Array<[number, number]> = [[130, 12], [200, 20], [270, 8]];

for (const [nom, angle, retournee] of [
  ['clé inclinée', 37, false],
  ['clé tête en bas', 100, false],
  ['clé pointe à gauche, dents en bas', 200, true],
] as Array<[string, number, boolean]>) {
  test(`vision : ${nom} → tête à gauche, dents en haut, repères et creux justes`, () => {
    const r = analyser(photo(angle, CREUX, retournee));
    assert.equal(r.redressement.miroir, retournee, 'clé retournée seulement si les dents étaient de l’autre côté');
    const { butee, pointe, basLame, hautLame, debut } = r.reperes;
    assert.ok(butee - debut > 100, 'la tête est à gauche du cran');
    assert.ok(Math.abs(pointe - butee - 250) <= 5, `cran → pointe : ${pointe - butee} px au lieu de 250`);
    assert.ok(Math.abs(basLame - hautLame - 40) <= 3, `hauteur de lame : ${basLame - hautLame} px au lieu de 40`);
    const p = recalculerCreux(r.profil, placementInitial(r.reperes), { seuil: 1, nombre: null });
    assert.equal(p.creux.length, 3);
    assert.equal(typeCle(p.creux.length), 'taillee');
    // Lame de 40 px = 8 mm : fonds des creux attendus à 5,6 / 4,0 / 6,4 mm du dos.
    // Tolérance de 3,5 px (0,7 mm ici) : la lame de synthèse ne fait que 40 px de haut, cinq fois moins qu'une vraie photo.
    const mm = mesurer(p, { xMm: null, yMm: 8, sourceX: 'aucune', sourceY: 'saisie' }).map((c) => c.profondeurMm ?? 0);
    [5.6, 4, 6.4].forEach((attendu, i) => assert.ok(Math.abs(mm[i] - attendu) <= 0.7, `creux ${i + 1} : ${mm[i]} mm au lieu de ${attendu}`));
  });
}

test('vision : une clé sans creux est une ébauche', () => {
  const r = analyser(photo(15, []));
  const p = recalculerCreux(r.profil, placementInitial(r.reperes), { seuil: 1, nombre: null });
  assert.equal(typeCle(p.creux.length), 'ebauche');
});

test('vision : le détourage enlève le papier et l’ombre, garde la clé', () => {
  const img = photo(0, CREUX);
  const m = detourer(img);
  const dedans = (px: number, py: number) => m.data[py * img.largeur + px];
  assert.equal(dedans(185, 300), 1, 'tête');
  assert.equal(dedans(385, 265), 1, 'lame');
  assert.equal(dedans(165, 260), 1, 'trou de la tête rebouché');
  assert.equal(dedans(20, 20), 0, 'papier');
  assert.equal(dedans(385, 292), 0, 'ombre sous la lame');
});

test('vision : une photo sans clé est refusée', () => {
  const vide: ImageRGBA = { largeur: 200, hauteur: 150, data: new Uint8ClampedArray(200 * 150 * 4).fill(230) };
  assert.throws(() => analyser(vide), CleIntrouvable);
});
