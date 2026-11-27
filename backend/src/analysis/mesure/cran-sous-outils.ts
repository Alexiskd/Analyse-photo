/**
 * Dix sous-outils du cran de butée : chacun regarde une marche du profil (candidate au titre de cran) sous un angle
 * que les six caractéristiques de l'outil « à cran » ne voient pas, et rend une note de 0 (ce n'est pas un cran) à 1
 * (c'est un cran). Ils servent à RECONNAÎTRE le cran (leur note d'ensemble entre dans le score de chaque marche, avec
 * le perceptron « cran/sous-outils » dès qu'il a appris) et à le POSITIONNER (`affinerCran` : pied de la face, au
 * dixième de colonne).
 *
 * Profil : une colonne par pixel de travail de la tête (0) vers la pointe (nb − 1) ; `hi` = haut de la clé (côté
 * dents), `lo` = bas ; `top` = haut nominal de la lame ; `H` = hauteur de lame ; `k` = première colonne côté pointe de
 * la marche (hi[k − 1], côté tête, est plus haut que hi[k]).
 *
 *  1. épaulement du bas aligné   — le bas de la clé fait aussi une marche, au même endroit (double épaulement) ;
 *  2. plateau de tête            — longueur pendant laquelle le haut reste au-dessus de la lame côté tête (une dent
 *                                  retombe tout de suite, une tête dure) ;
 *  3. fin de tête par la largeur — la marche tombe là où la largeur totale redevient celle de la lame ;
 *  4. angle de la face           — face presque verticale (cran) ou en pente (flanc de dent) ;
 *  5. pied de face plat          — la lame est plate juste après la marche ;
 *  6. rien de plus haut ensuite  — plus rien ne dépasse la lame entre la marche et la pointe (sinon c'est la jonction
 *                                  tête / col, trop vers la tête) ;
 *  7. dos droit ensuite          — le bas de la clé est droit après la marche (dos de la lame, plus la tête) ;
 *  8. stabilité multi-échelle    — la marche reste au même endroit quand le profil est lissé (vraie arête, pas un
 *                                  bord crénelé) ;
 *  9. accord avec la règle       — la marche est celle trouvée par les deux passes de l'outil butée ;
 * 10. netteté du bord            — la montée se fait en une ou deux colonnes (position bien définie).
 */
export const CRAN_SOUS_OUTILS = [
  'épaulement du bas aligné',
  'plateau de tête',
  'fin de tête par la largeur',
  'angle de la face',
  'pied de face plat',
  'rien de plus haut ensuite',
  'dos droit ensuite',
  'stabilité multi-échelle',
  'accord avec la règle',
  'netteté du bord',
];
/** Poids de chaque sous-outil dans la note d'ensemble (règle fixe, avant apprentissage). */
const POIDS = [0.6, 1.2, 1.2, 0.8, 0.5, 1.4, 0.7, 0.6, 0.8, 0.6];

export interface ProfilCran {
  hi: Float64Array;
  lo: Float64Array;
  nb: number;
  top: number;
  H: number;
  /** Colonne de l'épaulement trouvé par la règle de l'outil butée (−1 : aucun). */
  regle: number;
}

const c01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const fin = (v: Float64Array, a: number, b: number) => Array.from(v.subarray(Math.max(0, a), Math.max(0, b))).filter(Number.isFinite);
const mediane = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const centile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] : NaN;
};

/** Niveaux de part et d'autre de la marche : tête (médiane côté tête), pied (médiane côté pointe), montée. */
function niveaux(p: ProfilCran, k: number) {
  const w = Math.max(3, Math.round(0.05 * p.nb));
  const tete = mediane(fin(p.hi, k - w, k));
  const pied = mediane(fin(p.hi, k, k + Math.max(2, Math.round(w / 2))));
  return { w, tete, pied, montee: tete - pied };
}

/** Les dix notes (0 → 1) d'une marche candidate. */
export function cranSousOutils(p: ProfilCran, k: number): number[] {
  const { hi, lo, nb, top, H } = p;
  if (!(H > 2) || nb < 20 || k < 2 || k >= nb - 2) return new Array(CRAN_SOUS_OUTILS.length).fill(0);
  const { w, pied, montee } = niveaux(p, k);
  const ok = (j: number) => j >= 0 && j < nb && Number.isFinite(hi[j]);

  // 1. Épaulement du bas : plus forte marche du bas autour de k (le bas remonte de la tête vers la lame).
  let jb = -1, db = 0;
  for (let j = Math.max(1, k - 2 * w); j <= Math.min(nb - 1, k + 2 * w); j++) {
    if (!Number.isFinite(lo[j]) || !Number.isFinite(lo[j - 1])) continue;
    const d = lo[j] - lo[j - 1];
    if (d > db) [db, jb] = [d, j];
  }
  const bas = db >= 0.08 * H ? c01(1 - Math.abs(jb - k) / (2 * w)) : 0.3;

  // 2. Plateau de tête : colonnes de suite au-dessus de la lame en remontant vers la tête.
  let run = 0;
  for (let j = k - 1; j >= 0 && ok(j) && hi[j] > top + 0.2 * H; j--) run++;
  const plateau = c01(run / (0.12 * nb));

  // 3. Fin de tête par la largeur : en venant de la pointe, première colonne aussi large qu'une tête (3 de suite).
  let kW = -1;
  const large = (j: number) => ok(j) && hi[j] - lo[j] > 1.25 * H;
  for (let j = Math.floor(0.9 * nb); j >= 2; j--)
    if (large(j) && large(j - 1) && large(j - 2)) {
      kW = j + 1;
      break;
    }
  const largeur = kW < 0 ? 0 : c01(1 - Math.abs(k - kW) / (0.06 * nb));

  // 4. Angle de la face : nombre de colonnes pour passer de 80 % à 20 % de la montée.
  let face = 0;
  if (montee > 0.05 * H) {
    let a = k - 1;
    while (a > k - 2 * w && ok(a - 1) && hi[a] < pied + 0.8 * montee) a--;
    let b = a;
    while (b < k + 2 * w && ok(b + 1) && hi[b] > pied + 0.2 * montee) b++;
    face = c01(1 - (b - a - 1) / (0.03 * nb));
  }

  // 5. Pied de face plat : dispersion du haut juste après la marche.
  const apres = fin(hi, k, k + Math.max(3, Math.round(0.03 * nb)));
  const mp = mediane(apres);
  const plat = apres.length ? c01(1 - mediane(apres.map((v) => Math.abs(v - mp))) / (0.06 * H)) : 0;

  // 6. Rien de plus haut ensuite : part des colonnes entre la marche et la pointe qui dépassent la lame.
  const suite = fin(hi, k + Math.max(2, Math.round(0.02 * nb)), Math.floor(0.9 * nb));
  const dessus = suite.length ? suite.filter((v) => v > top + 0.15 * H).length / suite.length : 1;
  const rienPlusHaut = c01(1 - dessus / 0.08);

  // 7. Dos droit ensuite : le bas de la clé ne s'écarte pas de sa médiane sur le quart de longueur qui suit.
  const dosSeg = fin(lo, k, Math.min(Math.floor(0.9 * nb), k + Math.round(0.25 * nb)));
  const md = mediane(dosSeg);
  const dos = dosSeg.length >= 4 ? c01(1 - centile(dosSeg.map((v) => Math.abs(v - md)), 0.9) / (0.1 * H)) : 0;

  // 8. Stabilité multi-échelle : position de la plus forte descente pour trois lissages (1, 3 et 7 colonnes).
  const W = Math.max(3, Math.round(0.03 * nb));
  const pos: number[] = [];
  for (const l of [1, 3, 7]) {
    const h = Math.floor(l / 2);
    const s = (j: number) => {
      const v = fin(hi, j - h, j + h + 1);
      return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN;
    };
    // Un profil lissé étale la descente sur plusieurs colonnes égales : on garde le milieu de ce palier.
    let best = -Infinity, first = k, last = k;
    for (let j = Math.max(1 + h, k - W); j <= Math.min(nb - 1 - h, k + W); j++) {
      const d = s(j - 1) - s(j);
      if (!Number.isFinite(d)) continue;
      if (d > best + 1e-9) [best, first, last] = [d, j, j];
      else if (Math.abs(d - best) <= 1e-9 && j === last + 1) last = j;
    }
    pos.push((first + last) / 2);
  }
  const stable = c01(1 - (Math.max(...pos) - Math.min(...pos)) / (0.02 * nb + 1));

  // 9. Accord avec la règle (les deux passes de l'outil butée).
  const ecart = p.regle < 0 ? NaN : Math.abs(k - p.regle) / nb;
  const accord = Number.isNaN(ecart) ? 0.5 : ecart <= 0.01 ? 1 : ecart <= 0.05 ? 0.5 : 0;

  // 10. Netteté du bord : part de la montée faite en une seule colonne (± 2 colonnes autour de k).
  let saut = 0;
  for (let j = Math.max(1, k - 2); j <= Math.min(nb - 1, k + 2); j++) if (ok(j) && ok(j - 1)) saut = Math.max(saut, hi[j - 1] - hi[j]);
  const net = montee > 0.05 * H ? c01((saut / montee) * 1.2) : 0;

  return [bas, plateau, largeur, face, plat, rienPlusHaut, dos, stable, accord, net].map(r3);
}

/** Note d'ensemble des dix sous-outils (moyenne pondérée, 0 → 1). */
export function scoreSousOutils(v: number[]): number {
  let s = 0, ws = 0;
  POIDS.forEach((w, i) => {
    s += w * c01(v[i] ?? 0);
    ws += w;
  });
  return r3(s / ws);
}

/**
 * Positionnement fin du cran : pied de la face (là où le haut de la clé rejoint la lame, à 10 % de la montée près),
 * interpolé entre deux colonnes. La recherche reste à ± 1,2 % de la longueur de la colonne k ; sans face nette, k est
 * rendu tel quel.
 */
export function affinerCran(p: ProfilCran, k: number): number {
  const { hi, nb, H } = p;
  if (!(H > 2) || k < 2 || k >= nb - 2) return k;
  const { pied, montee } = niveaux(p, k);
  if (!(montee > 0.08 * H)) return k;
  const r = Math.max(2, Math.round(0.012 * nb));
  const seuil = pied + 0.1 * montee;
  for (let j = Math.max(1, k - r); j <= Math.min(nb - 1, k + r); j++) {
    const a = hi[j - 1], b = hi[j];
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= seuil || b > seuil) continue;
    // Le haut passe sous le seuil entre j − 1 et j : position interpolée.
    return Math.round((j - 1 + (a - seuil) / (a - b)) * 10) / 10;
  }
  return k;
}
