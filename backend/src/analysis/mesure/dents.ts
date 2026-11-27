/**
 * Outil « dents » : place chaque dent des deux bords de la lame et donne sa hauteur.
 *
 * Une dent est un sommet du bord : entre deux creux, ou entre un creux et un bout de la lame (partie non taillée). Sur le bord du haut, les
 * sommets sont les maxima du profil ; sur le bord du bas (clé à double profil), ce sont les points les plus bas. La
 * hauteur d'une dent se mesure de son sommet jusqu'à la ligne du bord opposé : « côté plat » (ou « bord à dent 2 »)
 * pour une dent du haut, « dent la plus haute » du haut pour une dent du bas — la même règle que la profondeur d'un
 * creux d'une clé à double profil. Un bord sans relief (ébauche, dos plat) n'a pas de dent.
 */
import type { Point } from '../analysis.types';

export interface Dent {
  /** Numéro de la dent sur son bord, du cran vers la pointe. */
  index: number;
  bord: 'haut' | 'bas';
  /** Position le long de X depuis le cran (px). */
  xPx: number;
  /** Sommet de la dent et son aplomb sur la ligne du bord opposé (px de la photo). */
  sommet: Point;
  pied: Point;
  /** Hauteur du sommet jusqu'à la ligne du bord opposé (px, mm si l'échelle est connue). */
  hauteurPx: number;
  xMm: number | null;
  hauteurMm: number | null;
}

/**
 * Indices des sommets d'un bord : un par intervalle entre deux fonds de creux, plus un avant le premier creux et un
 * après le dernier (parties non taillées de la lame). `prof` : profil lissé du bord, croissant vers l'extérieur du bord
 * (haut : hauteur ; bas : −position) ; `fonds` : indices des fonds de creux de ce bord ; `from` / `to` : portion utile
 * de la lame. Un palier donne un seul sommet, placé en son milieu (points à moins de `tol` sous le maximum). Sans creux,
 * le bord n'a pas de dent.
 */
export function sommetsDents(prof: number[], from: number, to: number, fonds: number[], tol: number): number[] {
  const f = [...new Set(fonds.filter((i) => i > from && i < to - 1))].sort((a, b) => a - b);
  if (!f.length) return [];
  const bornes = [from, ...f, to - 1];
  const out: number[] = [];
  for (let k = 0; k + 1 < bornes.length; k++) {
    const a = bornes[k], b = bornes[k + 1];
    if (b - a < 2) continue;
    let im = a;
    for (let i = a; i <= b; i++) if (prof[i] > prof[im]) im = i;
    // Un bout de lame sans relief (le profil ne remonte pas au-dessus du fond voisin) n'est pas une dent.
    if (prof[im] - Math.min(prof[a], prof[b]) < tol && (k === 0 || k === bornes.length - 2)) continue;
    let g = im, d = im;
    while (d + 1 <= b && prof[d + 1] >= prof[im] - tol) d++;
    while (g - 1 >= a && prof[g - 1] >= prof[im] - tol) g--;
    out.push(Math.round((g + d) / 2));
  }
  return out;
}

/**
 * Dents d'un bord. `xs` : position de chaque repère le long de X ; `tSommet(i)` : position du bord le long de Y au
 * repère i ; `tOppose` : ligne du bord opposé ; `at(x, t)` : point de la photo ; `mm` : échelles X et Y (null : px).
 */
export function dentsDuBord(
  bord: 'haut' | 'bas',
  indices: number[],
  xs: number[],
  tSommet: (i: number) => number,
  tOppose: number,
  at: (x: number, t: number) => Point,
  mm: { x: number | null; y: number | null },
): Dent[] {
  const r2 = (v: number) => Math.round(v * 100) / 100, r3 = (v: number) => Math.round(v * 1000) / 1000;
  return indices.map((i, k) => {
    const t = tSommet(i), h = Math.abs(t - tOppose);
    const s = at(xs[i], t), p = at(xs[i], tOppose);
    return {
      index: k + 1,
      bord,
      xPx: r2(xs[i]),
      sommet: [r2(s[0]), r2(s[1])],
      pied: [r2(p[0]), r2(p[1])],
      hauteurPx: r2(h),
      xMm: mm.x ? r3(xs[i] * mm.x) : null,
      hauteurMm: mm.y ? r3(h * mm.y) : null,
    };
  });
}
