/**
 * Position et profondeur de chaque creux par moyenne globale des filtres.
 *
 * Un creux trouvé sur le nuage de repères (profil dense fusionné) est relu sur plusieurs profils de la même lame,
 * chacun issu d'un filtre différent :
 *  - nuage : profil dense des repères (fusion découpage / gradient / mi-niveau, lissé) ;
 *  - noir et blanc : bord du masque de détourage (la clé blanche sur fond noir) ;
 *  - gradient : bord le plus net sur la photo agrandie (upscale) en pleine résolution ;
 *  - mi-niveau : passage au gris moyen métal / fond sur la photo agrandie (insensible au flou).
 * Sur chaque profil, deux méthodes donnent le centre du creux :
 *  - V : deux droites ajustées par moindres carrés sur les flancs (entre 20 % et 85 % de la remontée) ; le centre est
 *    leur intersection (fond arrondi, bruit ou ombre au fond sans effet) ;
 *  - minimum : sommet de la parabole par les trois hauteurs autour du point le plus bas.
 *  - moteur géométrique (moteur-v.ts), sur la moyenne des profils de tous les filtres : V, V à fond plat, V à fond
 *    arrondi et U essayés par force brute (positions, pentes, largeurs de fond) ; la forme la plus ressemblante donne
 *    un centre, pesant d'autant plus que la ressemblance est forte.
 * Le centre retenu est la moyenne de toutes ces estimations, pondérée par leur qualité (résidu de l'ajustement en V,
 * ressemblance du moteur géométrique, écart à la médiane) ; la profondeur est la moyenne des profondeurs lues à ce
 * centre sur chaque profil.
 * La dispersion des estimations donne la confiance du creux.
 */
import { AjustementV, moteurGeometriqueV } from './moteur-v';

export interface ProfilFiltre {
  nom: 'nuage' | 'noir-blanc' | 'gradient' | 'mi-niveau';
  /** Hauteur du bord des entailles le long de X (même échantillonnage que xs), lissée. */
  h: number[];
}

export interface EstimationCreux {
  filtre: ProfilFiltre['nom'] | 'moyenne';
  methode: 'V' | 'minimum' | 'geometrie' | 'fraise-commune' | 'grille';
  x: number;
  poids: number;
}

export interface FusionCreux {
  /** Centre (px le long de X depuis le cran) et hauteur du fond (px) retenus. */
  x: number;
  h: number;
  /** Profondeur (nominale − fond) moyenne des filtres. */
  profondeur: number;
  /** Écart-type des centres (px) et confiance 0 → 1. */
  dispersion: number;
  confiance: number;
  estimations: EstimationCreux[];
  /** Forme la plus ressemblante trouvée par le moteur géométrique sur la moyenne des filtres. */
  geometrie?: AjustementV | null;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Hauteur interpolée d'un profil à la position x (xs croissants). */
export function hauteurA(xs: number[], h: number[], x: number): number {
  if (x <= xs[0]) return h[0];
  for (let i = 1; i < xs.length; i++)
    if (xs[i] >= x) {
      const t = xs[i] !== xs[i - 1] ? (x - xs[i - 1]) / (xs[i] - xs[i - 1]) : 0;
      return h[i - 1] + (h[i] - h[i - 1]) * t;
    }
  return h[h.length - 1];
}

/** Droite h = a·x + b par moindres carrés ; résidu moyen absolu. */
function droite(px: number[], ph: number[]): { a: number; b: number; residu: number } | null {
  const n = px.length;
  if (n < 3) return null;
  const mx = px.reduce((s, v) => s + v, 0) / n, mh = ph.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) (sxy += (px[i] - mx) * (ph[i] - mh)), (sxx += (px[i] - mx) ** 2);
  if (sxx <= 0) return null;
  const a = sxy / sxx, b = mh - a * mx;
  const residu = px.reduce((s, x, i) => s + Math.abs(ph[i] - (a * x + b)), 0) / n;
  return { a, b, residu };
}

/**
 * Centre d'un creux sur un profil par l'ajustement en V : flancs gauche et droit pris entre 20 % et 85 % de la remontée
 * (le fond, souvent plat ou arrondi, et le haut des dents sont écartés). null si un flanc manque ou n'a pas le bon sens.
 */
export function centreV(xs: number[], h: number[], i0: number, i1: number): { x: number; residu: number } | null {
  if (i1 - i0 < 4) return null;
  let iMin = i0;
  for (let i = i0; i <= i1; i++) if (h[i] < h[iMin]) iMin = i;
  const hb = h[iMin];
  const hl = Math.max(...h.slice(i0, iMin + 1)), hr = Math.max(...h.slice(iMin, i1 + 1));
  const prom = Math.min(hl, hr) - hb;
  if (!(prom > 0)) return null;
  const bas = hb + 0.2 * prom, haut = hb + 0.85 * prom;
  const gx: number[] = [], gh: number[] = [], dx: number[] = [], dh: number[] = [];
  for (let i = i0; i < iMin; i++) if (h[i] >= bas && h[i] <= haut) gx.push(xs[i]), gh.push(h[i]);
  for (let i = iMin + 1; i <= i1; i++) if (h[i] >= bas && h[i] <= haut) dx.push(xs[i]), dh.push(h[i]);
  const g = droite(gx, gh), d = droite(dx, dh);
  if (!g || !d || g.a >= 0 || d.a <= 0) return null;
  const x = (d.b - g.b) / (g.a - d.a);
  if (!(x >= xs[i0] && x <= xs[i1])) return null;
  return { x, residu: (g.residu * gx.length + d.residu * dx.length) / (gx.length + dx.length) };
}

/** Centre d'un creux par le minimum (sommet de la parabole par les trois hauteurs autour du point le plus bas). */
export function centreMinimum(xs: number[], h: number[], i0: number, i1: number): number {
  let i = i0;
  for (let k = i0; k <= i1; k++) if (h[k] < h[i]) i = k;
  if (i > 0 && i < h.length - 1) {
    const a = h[i - 1], b = h[i], c = h[i + 1], den = a - 2 * b + c;
    if (den > 1e-9) {
      const off = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
      return xs[i] + off * ((xs[Math.min(xs.length - 1, i + 1)] - xs[Math.max(0, i - 1)]) / 2);
    }
  }
  return xs[i];
}

/**
 * Moyenne globale des filtres pour un creux entre les indices i0 et i1 (bornes du creux sur le nuage).
 * nominal : hauteur de la lame non taillée (px), pour la profondeur.
 */
export function fusionnerCreux(xs: number[], profils: ProfilFiltre[], i0: number, i1: number, nominal: number, extra: EstimationCreux[] = []): FusionCreux | null {
  const a = Math.max(0, i0), b = Math.min(xs.length - 1, i1);
  if (b - a < 2) return null;
  const est: EstimationCreux[] = [];
  for (const p of profils) {
    if (p.h.length !== xs.length || p.h.slice(a, b + 1).some((v) => !Number.isFinite(v))) continue;
    const v = centreV(xs, p.h, a, b);
    // Poids du V : plus les flancs sont droits (résidu faible), plus il compte ; le minimum compte moitié moins.
    if (v) est.push({ filtre: p.nom, methode: 'V', x: v.x, poids: 1 / (0.5 + v.residu) });
    est.push({ filtre: p.nom, methode: 'minimum', x: centreMinimum(xs, p.h, a, b), poids: 0.5 });
  }
  // Moteur géométrique sur la moyenne des profils de tous les filtres (point par point).
  const valides = profils.filter((p) => p.h.length === xs.length);
  let geometrie: AjustementV | null = null;
  if (valides.length) {
    const moyenne = xs.map((_, i) => valides.reduce((s, p) => s + p.h[i], 0) / valides.length);
    geometrie = moteurGeometriqueV(xs, moyenne, a, b, nominal);
    if (geometrie && geometrie.ressemblance > 0) est.push({ filtre: 'moyenne', methode: 'geometrie', x: geometrie.x, poids: 3 * geometrie.ressemblance });
  }
  // Estimations venues des contraintes entre creux (fraise commune, grille des positions).
  for (const e of extra) if (Number.isFinite(e.x) && e.poids > 0) est.push(e);
  if (!est.length) return null;
  // Estimations aberrantes (à plus de 3 × l'écart médian de la médiane) écartées avant la moyenne.
  const tri = est.map((e) => e.x).sort((p, q) => p - q);
  const med = tri[tri.length >> 1];
  const mad = [...tri].map((x) => Math.abs(x - med)).sort((p, q) => p - q)[tri.length >> 1];
  const lim = Math.max(1, 3 * mad);
  const gardees = est.filter((e) => Math.abs(e.x - med) <= lim);
  const sw = gardees.reduce((s, e) => s + e.poids, 0);
  const x = gardees.reduce((s, e) => s + e.poids * e.x, 0) / sw;
  const disp = Math.sqrt(gardees.reduce((s, e) => s + e.poids * (e.x - x) ** 2, 0) / sw);
  // Profondeur : moyenne des profondeurs lues au centre retenu sur chaque profil.
  const fonds = profils.filter((p) => p.h.length === xs.length).map((p) => hauteurA(xs, p.h, x)).filter(Number.isFinite);
  const h = fonds.reduce((s, v) => s + v, 0) / fonds.length;
  const largeur = Math.max(1, xs[b] - xs[a]);
  return {
    x: r3(x),
    h: r3(h),
    profondeur: r3(Math.max(0, nominal - h)),
    dispersion: r3(disp),
    confiance: r3(Math.max(0, Math.min(1, 1 - disp / (0.15 * largeur))) * (gardees.length / est.length)),
    estimations: est.map((e) => ({ ...e, x: r3(e.x), poids: r3(e.poids) })),
    geometrie,
  };
}
