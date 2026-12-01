/**
 * Repérage GÉOMÉTRIQUE des éléments d'une clé plate (tête, butée, lame, dents, pointe), mêlé au repérage TRACÉ
 * (autoKeyEnds : marches du profil, outil « à cran », bout).
 *
 * Un seul contexte partagé (profilCle) : la silhouette est lue UNE fois dans le repère de la clé (colonnes de 1 px le
 * long de X : haut, bas, pixels pleins) et sert à tous les outils (tracé et géométrie) au lieu que chacun relise
 * l'image. Les formes possibles de chaque élément sont décrites dans formes-cle.json (profils normalisés : cercle,
 * ellipse, triangle, trapèze, marche, rampe…) ; chaque élément mesuré est comparé à ses formes et la plus proche
 * l'emporte (score = 1 − écart quadratique moyen).
 *
 * Mélange : le cran de butée et la pointe géométriques sont fondus avec ceux du tracé, avec un poids donné par les
 * perceptrons « geometrie/butee » et « geometrie/pointe » de cleservia (appris des corrections : la géométrie avait-elle
 * raison ?). Tant qu'ils n'ont rien appris, poids prudent : la géométrie ne compte que si les deux repérages
 * s'accordent déjà (écart < 5 % de la longueur).
 */
import type { Point } from '../analysis.types';
import type { KeyFrame, Segmentation } from './segmentation';
import formes from './formes-cle.json';

export type ProfilForme =
  | 'cercle'
  | 'ellipse'
  | 'plat'
  | 'trapeze'
  | 'triangle'
  | 'marche'
  | 'rampe'
  | 'rampe-descendante'
  | 'quart-cercle'
  | 'marche-descendante';

/** Réglages communs à tous les éléments (formes-cle.json → « reglages »). */
export const REGLAGES_GEO = formes.reglages;

/** Contexte partagé : silhouette de la clé lue une fois, colonne par colonne le long de X (px de travail). */
export interface ProfilCle {
  hi: Float64Array;
  lo: Float64Array;
  /** Pixels de la clé dans chaque colonne (remplissage : trou de porte-clés). */
  plein: Float64Array;
  sMin: number;
  sMax: number;
  /** Longueur de la silhouette le long de X et nombre de colonnes. */
  L: number;
  nb: number;
  /** Hauteur moyenne (Y) de la silhouette sur les 0,5 % finaux : milieu de la pointe. */
  tBout: number;
  /** Colonne / hauteur (repère de la clé, px de travail) → point de la photo originale. */
  toImg: (s: number, t: number) => Point;
}

export function profilCle(seg: Segmentation, f: KeyFrame): ProfilCle | null {
  const { width: w, height: h, labels, scale } = seg;
  const [ux, uy] = f.u;
  const [nx, ny] = f.n;
  const ox = f.origin[0] * scale, oy = f.origin[1] * scale;
  let sMin = Infinity, sMax = -Infinity;
  const ss: number[] = [], ts: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== f.componentId) continue;
      const s = (x - ox) * ux + (y - oy) * uy;
      ss.push(s);
      ts.push((x - ox) * nx + (y - oy) * ny);
      if (s < sMin) sMin = s;
      if (s > sMax) sMax = s;
    }
  const L = sMax - sMin;
  if (!(L > 20)) return null;
  const nb = Math.floor(L) + 1;
  const hi = new Float64Array(nb).fill(-Infinity), lo = new Float64Array(nb).fill(Infinity), plein = new Float64Array(nb);
  const boutDe = sMax - Math.max(2, 0.005 * L);
  let tSum = 0, tN = 0;
  for (let i = 0; i < ss.length; i++) {
    const k = Math.min(nb - 1, Math.floor(ss[i] - sMin));
    if (ts[i] > hi[k]) hi[k] = ts[i];
    if (ts[i] < lo[k]) lo[k] = ts[i];
    plein[k]++;
    if (ss[i] >= boutDe) {
      tSum += ts[i];
      tN++;
    }
  }
  const toImg = (s: number, t: number): Point => [(ox + s * ux + t * nx) / scale, (oy + s * uy + t * ny) / scale];
  return { hi, lo, plein, sMin, sMax, L, nb, tBout: tN ? tSum / tN : 0, toImg };
}

/** Profil normalisé (x et y dans [0, 1]) de chaque forme de formes-cle.json. */
const PROFILS: Record<ProfilForme, (x: number) => number> = {
  cercle: (x) => Math.sqrt(Math.max(0, 1 - (2 * x - 1) ** 2)),
  ellipse: (x) => Math.sqrt(Math.max(0, 1 - (2 * x - 1) ** 2)),
  plat: () => 1,
  trapeze: (x) => Math.min(1, 3 * x, 3 * (1 - x)),
  triangle: (x) => 1 - Math.abs(2 * x - 1),
  marche: (x) => (x < 0.5 ? 1 : 0),
  rampe: (x) => 1 - x,
  'rampe-descendante': (x) => 1 - x,
  'quart-cercle': (x) => Math.sqrt(Math.max(0, 1 - x * x)),
  'marche-descendante': (x) => (x < 0.85 ? 1 : 0),
};

type ElementGeo = keyof typeof formes.elements;

export interface FormeTrouvee {
  element: ElementGeo;
  forme: string;
  libelle: string;
  /** 1 − écart quadratique moyen au profil de la forme (0 → 1). */
  score: number;
  /** Début et fin de l'élément, en fraction de la longueur (tête → pointe). */
  debut: number;
  fin: number;
}

export interface ReperageGeo {
  tete: FormeTrouvee | null;
  /** Trou de porte-clés dans la tête (remplissage < reglages.trouRemplissage). */
  trou: boolean;
  butee: (FormeTrouvee & { point: Point }) | null;
  lame: FormeTrouvee | null;
  dents: FormeTrouvee[];
  pointe: (FormeTrouvee & { point: Point }) | null;
  /** Largeur nominale de la lame (px de travail). */
  largeurLame: number;
}

const lisser = (v: number[], r: number) => v.map((_, i) => {
  let s = 0, n = 0;
  for (let j = Math.max(0, i - r); j <= Math.min(v.length - 1, i + r); j++) if (Number.isFinite(v[j])) (s += v[j]), n++;
  return n ? s / n : NaN;
});

/** Échantillons normalisés d'un profil (x ∈ [0, 1], y ramené à [0, 1]). */
function echantillonner(v: number[], n: number): number[] {
  const ok = v.filter(Number.isFinite);
  if (ok.length < 3) return [];
  const lo = Math.min(...ok), hi = Math.max(...ok), d = hi - lo || 1;
  return Array.from({ length: n }, (_, i) => {
    const x = (i / (n - 1)) * (v.length - 1);
    const a = Math.floor(x), b = Math.min(v.length - 1, a + 1);
    const va = Number.isFinite(v[a]) ? v[a] : lo, vb = Number.isFinite(v[b]) ? v[b] : va;
    return (va + (vb - va) * (x - a) - lo) / d;
  });
}

/** Forme la plus proche parmi celles de l'élément (formes-cle.json). */
function meilleureForme(element: ElementGeo, ech: number[], debut: number, fin: number, bonus: Record<string, number> = {}): FormeTrouvee | null {
  if (!ech.length) return null;
  let best: FormeTrouvee | null = null;
  for (const [cle, def] of Object.entries(formes.elements[element].formes)) {
    const p = PROFILS[def.profil as ProfilForme];
    if (!p) continue;
    const mse = ech.reduce((s, y, i) => s + (y - p(i / (ech.length - 1))) ** 2, 0) / ech.length;
    const score = Math.max(0, Math.min(1, 1 - Math.sqrt(mse) + (bonus[cle] ?? 0)));
    if (!best || score > best.score) best = { element, forme: cle, libelle: def.libelle, score: Math.round(score * 1000) / 1000, debut, fin };
  }
  return best;
}

/** Repérage géométrique des éléments de la clé sur le contexte partagé. */
export function reperageGeometrique(p: ProfilCle): ReperageGeo | null {
  const R = REGLAGES_GEO;
  const { hi, lo, plein, nb } = p;
  const larg = Array.from({ length: nb }, (_, k) => (Number.isFinite(hi[k]) && Number.isFinite(lo[k]) ? hi[k] - lo[k] : NaN));
  const ls = lisser(larg, R.lissage);
  const lame = ls.slice(Math.floor(R.lameDebut * nb), Math.floor(R.lameFin * nb)).filter(Number.isFinite).sort((a, b) => a - b);
  if (lame.length < 5) return null;
  const W = lame[Math.floor(lame.length / 2)];
  if (!(W > 2)) return null;
  const f = (k: number) => Math.round((k / Math.max(1, nb - 1)) * 1000) / 1000;

  // Tête : depuis le bout côté tête, colonnes nettement plus larges que la lame ; elle finit au cran de butée.
  let finTete = 0;
  for (let k = 0; k < Math.floor(R.lameDebut * nb); k++) if (ls[k] > R.teteRapport * W) finTete = k;
  const tete = finTete > 3 ? meilleureForme('tete', echantillonner(ls.slice(0, finTete + 1), R.echantillons), 0, f(finTete), formeTeteBonus(ls.slice(0, finTete + 1), finTete)) : null;
  let remplie = 0, aire = 0;
  for (let k = 0; k <= finTete; k++) if (Number.isFinite(larg[k])) (remplie += plein[k]), (aire += larg[k] + 1);
  const trou = !!tete && aire > 0 && remplie / aire < R.trouRemplissage;

  // Butée : haut du profil autour de la fin de la tête (± 4 % de la longueur) — marche nette ou épaulement en biais.
  let butee: ReperageGeo['butee'] = null;
  if (tete) {
    const r = Math.max(3, Math.round(0.04 * nb));
    const a = Math.max(0, finTete - r), b = Math.min(nb - 1, finTete + r);
    const fb = meilleureForme('butee', echantillonner(lisser(Array.from(hi.subarray(a, b + 1)), 1), R.echantillons), f(a), f(b));
    if (fb) {
      const t = Number.isFinite(hi[finTete + 1]) ? hi[finTete + 1] : hi[finTete];
      butee = { ...fb, point: p.toImg(p.sMin + finTete + 1, t) };
    }
  }

  // Pointe : depuis le bout, colonnes plus étroites que la lame (biseau, arrondi ou bout droit).
  let debutPointe = nb - 1;
  for (let k = nb - 1; k > Math.floor(R.lameFin * nb * 0.8); k--) if (ls[k] < R.pointeRapport * W) debutPointe = k;
  else break;
  const zone = ls.slice(Math.max(0, debutPointe - Math.round(0.02 * nb)), nb);
  const fp = meilleureForme('pointe', echantillonner(zone, R.echantillons), f(debutPointe), 1);
  const pointe = fp ? { ...fp, point: p.toImg(p.sMax, p.tBout) } : null;

  // Lame et dents : haut du profil entre la butée et la pointe ; dents = sommets entre deux creux, assez saillants.
  const a0 = Math.max(finTete + 1, Math.floor(0.02 * nb)), a1 = Math.max(a0 + 1, debutPointe);
  const haut = lisser(Array.from(hi.subarray(a0, a1)), 1);
  const lameForme = meilleureForme('lame', echantillonner(ls.slice(a0, a1), R.echantillons).map(() => 1), f(a0), f(a1));
  const dents: FormeTrouvee[] = [];
  const minima: number[] = [];
  for (let i = 1; i < haut.length - 1; i++) if (haut[i] <= haut[i - 1] && haut[i] < haut[i + 1]) minima.push(i);
  for (let j = 0; j + 1 < minima.length; j++) {
    const seg = haut.slice(minima[j], minima[j + 1] + 1);
    const sommet = Math.max(...seg.filter(Number.isFinite));
    const pied = Math.max(haut[minima[j]], haut[minima[j + 1]]);
    if (!(sommet - pied >= R.dentHauteurMin * W) || seg.length < 4) continue;
    const d = meilleureForme('dent', echantillonner(seg, R.echantillons), f(a0 + minima[j]), f(a0 + minima[j + 1]));
    if (d) dents.push(d);
  }
  return { tete, trou, butee, lame: lameForme, dents, pointe, largeurLame: W };
}

/** Rond ou ovale : rapport longueur / largeur de la tête (≈ 1 → rond, sinon ovale). */
function formeTeteBonus(largeurs: number[], n: number): Record<string, number> {
  const max = Math.max(...largeurs.filter(Number.isFinite));
  if (!(max > 0)) return {};
  const rapport = n / max;
  const rond = Math.abs(Math.log(rapport)) < 0.2;
  return { cercle: rond ? 0.05 : -0.05, ovale: rond ? -0.05 : 0.05 };
}

/** Entrées des perceptrons « geometrie/* » (descripteur du repérage géométrique comparé au tracé). */
export const GEO_FEATURES = [
  'score tête',
  'score butée',
  'score pointe',
  'longueur de tête (fraction)',
  'longueur de pointe (fraction)',
  'dents / 10',
  'écart butée géométrie − tracé (fraction, + vers la pointe)',
  'écart pointe géométrie − tracé (fraction, + au-delà)',
];

/** Descripteur pour les perceptrons, l'écart étant mesuré le long de X en fraction de la longueur. */
export function geoFeatures(g: ReperageGeo, xOf: (p: Point) => number, L: number, butee: Point, pointe: Point): number[] {
  const r = (v: number) => Math.round(v * 10000) / 10000;
  return [
    g.tete?.score ?? 0,
    g.butee?.score ?? 0,
    g.pointe?.score ?? 0,
    g.tete?.fin ?? 0,
    g.pointe ? 1 - g.pointe.debut : 0,
    Math.min(2, g.dents.length / 10),
    g.butee ? r((xOf(g.butee.point) - xOf(butee)) / L) : 0,
    g.pointe ? r((xOf(g.pointe.point) - xOf(pointe)) / L) : 0,
  ];
}

/**
 * Poids de la géométrie dans le mélange (0 → 1). `appris` : sortie du perceptron (null s'il n'a rien appris) ; sinon
 * poids prudent, seulement quand la forme est sûre et que géométrie et tracé s'accordent déjà.
 */
export function poidsGeo(score: number, ecart: number, appris: number | null): number {
  if (!(score >= REGLAGES_GEO.scoreMin)) return 0;
  if (appris !== null) return Math.max(0, Math.min(1, appris));
  return Math.abs(ecart) < 0.05 ? 0.3 : 0;
}

/**
 * Rugosité des deux bords de la lame (colonnes [a, b) du contexte) : écart médian absolu au tracé d'une droite ajustée
 * (moindres carrés) sur le haut puis sur le bas. Le bord des dents est rugueux, le dos est droit — ce qui reste vrai
 * sur une photo agrandie (upscale), où les arêtes adoucies trompent les détecteurs fondés sur les marches.
 */
export function rugositeBords(p: ProfilCle, a: number, b: number): { haut: number; bas: number } | null {
  const lo = Math.max(0, Math.floor(a)), hiK = Math.min(p.nb, Math.floor(b));
  const haut = rugosite(Array.from(p.hi.subarray(lo, hiK))), bas = rugosite(Array.from(p.lo.subarray(lo, hiK)));
  return Number.isFinite(haut) && Number.isFinite(bas) ? { haut, bas } : null;
}

/** Écart médian absolu d'un bord (valeurs par colonne) à sa droite des moindres carrés ; NaN si trop peu de colonnes. */
export function rugosite(v: ArrayLike<number>): number {
  const pts: Array<[number, number]> = [];
  for (let k = 0; k < v.length; k++) if (Number.isFinite(v[k])) pts.push([k, v[k]]);
  if (pts.length < 10) return NaN;
  const n = pts.length;
  const mx = pts.reduce((s, q) => s + q[0], 0) / n, my = pts.reduce((s, q) => s + q[1], 0) / n;
  let sxy = 0, sxx = 0;
  for (const [x, y] of pts) (sxy += (x - mx) * (y - my)), (sxx += (x - mx) ** 2);
  const pente = sxx ? sxy / sxx : 0;
  const res = pts.map(([x, y]) => Math.abs(y - (my + pente * (x - mx)))).sort((u, w) => u - w);
  return res[Math.floor(n / 2)];
}

/**
 * Côté des dents d'après la rugosité : +1 = haut (Y positif), −1 = bas, 0 = indécis (bords trop semblables : clé à
 * double profil ou photo trop lisse). Seuil : un bord au moins 1,5 fois plus rugueux que l'autre.
 */
export function coteDents(r: { haut: number; bas: number } | null, seuil = 1.5): 1 | -1 | 0 {
  if (!r) return 0;
  const h = r.haut + 0.25, b = r.bas + 0.25;
  return h >= seuil * b ? 1 : b >= seuil * h ? -1 : 0;
}

/**
 * Méthode « dents vers le haut » : cinq indices indépendants votent pour le bord des dents. Chaque vote est compris
 * entre −1 (dents en bas, Y négatif) et +1 (dents en haut, Y positif) ; la somme pondérée décide.
 *  1. Rugosité : le bord des dents s'écarte de sa droite, le dos non (écart médian absolu).
 *  2. Creux : nombre de creux marqués (minimums locaux proéminents) sur chaque bord de la lame.
 *  3. Rectitude : part des colonnes collées à la droite du bord (le dos est droit sur presque toute la lame).
 *  4. Épaulement : la marche tête → lame (cran de butée) est du côté des dents.
 *  5. Biseau : à la pointe, c'est le bord des dents qui descend vers le dos (le dos reste droit jusqu'au bout).
 */
export const VOTES_DENTS = ['rugosité', 'creux', 'rectitude', 'épaulement', 'biseau'] as const;
const POIDS_VOTES = [1, 1, 0.8, 0.7, 0.5];

export interface VoteDents {
  /** Somme pondérée normalisée (−1 → +1) : > 0 = dents en haut. */
  score: number;
  /** Côté retenu : +1 haut, −1 bas, 0 indécis (|score| < 0,25). */
  cote: 1 | -1 | 0;
  votes: number[];
}

/** Droite des moindres carrés d'un bord sur [a, b) : écarts de chaque colonne à la droite. */
function ecartsDroite(v: Float64Array, a: number, b: number): number[] {
  const pts: Array<[number, number]> = [];
  for (let k = Math.max(0, Math.floor(a)); k < Math.min(v.length, Math.floor(b)); k++) if (Number.isFinite(v[k])) pts.push([k, v[k]]);
  if (pts.length < 10) return [];
  const n = pts.length, mx = pts.reduce((s, q) => s + q[0], 0) / n, my = pts.reduce((s, q) => s + q[1], 0) / n;
  let sxy = 0, sxx = 0;
  for (const [x, y] of pts) (sxy += (x - mx) * (y - my)), (sxx += (x - mx) ** 2);
  const pente = sxx ? sxy / sxx : 0;
  return pts.map(([x, y]) => y - (my + pente * (x - mx)));
}

/** Creux marqués d'un bord (valeurs croissantes vers l'extérieur) : minimums de proéminence ≥ `prom`. */
function creuxMarques(v: number[], prom: number): number {
  let n = 0;
  for (let i = 1; i < v.length - 1; i++) {
    if (!(v[i] <= v[i - 1] && v[i] < v[i + 1])) continue;
    let g = v[i], d = v[i];
    for (let k = i - 1; k >= 0 && v[k] >= v[i]; k--) g = Math.max(g, v[k]);
    for (let k = i + 1; k < v.length && v[k] >= v[i]; k++) d = Math.max(d, v[k]);
    if (Math.min(g, d) - v[i] >= prom) n++;
  }
  return n;
}

const vote = (haut: number, bas: number) => (haut + bas > 1e-9 ? Math.max(-1, Math.min(1, (haut - bas) / (haut + bas))) : 0);

export function voteDentsHaut(p: ProfilCle): VoteDents | null {
  const { hi, lo, nb } = p;
  const a = 0.45 * nb, b = 0.9 * nb;
  const eh = ecartsDroite(hi, a, b), eb = ecartsDroite(lo, a, b);
  if (!eh.length || !eb.length) return null;
  const med = (v: number[]) => [...v].sort((x, y) => x - y)[v.length >> 1];
  const W = med(Array.from({ length: Math.floor(b) - Math.floor(a) }, (_, i) => hi[Math.floor(a) + i] - lo[Math.floor(a) + i]).filter(Number.isFinite)) || 1;
  // 1. Rugosité.
  const v1 = vote(med(eh.map(Math.abs)) + 0.25, med(eb.map(Math.abs)) + 0.25);
  // 2. Creux marqués (le bas est lu « de l'autre côté » : −lo).
  const lame = (v: Float64Array, s: number) => Array.from(v.subarray(Math.floor(a), Math.floor(b))).filter(Number.isFinite).map((x) => s * x);
  const v2 = vote(creuxMarques(lame(hi, 1), 0.06 * W), creuxMarques(lame(lo, -1), 0.06 * W));
  // 3. Rectitude : part des colonnes à plus de 2 % de la largeur de la droite (plus il y en a, moins c'est un dos).
  const hors = (e: number[]) => e.filter((x) => Math.abs(x) > 0.02 * W + 0.5).length / e.length;
  const v3 = vote(hors(eh) + 0.02, hors(eb) + 0.02);
  // 4. Épaulement : saillie de la tête au-dessus (haut) et au-dessous (bas) de la lame, juste avant la lame.
  const nivH = med(lame(hi, 1)), nivB = med(lame(lo, 1));
  let sh = 0, sb = 0;
  for (let k = Math.floor(0.05 * nb); k < Math.floor(0.4 * nb); k++) {
    if (Number.isFinite(hi[k])) sh = Math.max(sh, hi[k] - nivH);
    if (Number.isFinite(lo[k])) sb = Math.max(sb, nivB - lo[k]);
  }
  const v4 = vote(sh + 0.02 * W, sb + 0.02 * W);
  // 5. Biseau de la pointe : de combien chaque bord rentre vers l'intérieur sur les 6 % finaux.
  let rh = 0, rb = 0;
  for (let k = Math.floor(0.94 * nb); k < nb; k++) {
    if (Number.isFinite(hi[k])) rh = Math.max(rh, nivH - hi[k]);
    if (Number.isFinite(lo[k])) rb = Math.max(rb, lo[k] - nivB);
  }
  const v5 = vote(rh + 0.02 * W, rb + 0.02 * W);
  const votes = [v1, v2, v3, v4, v5].map((x) => Math.round(x * 1000) / 1000);
  const score = votes.reduce((s, x, i) => s + x * POIDS_VOTES[i], 0) / POIDS_VOTES.reduce((s, x) => s + x, 0);
  return { score: Math.round(score * 1000) / 1000, cote: score >= 0.25 ? 1 : score <= -0.25 ? -1 : 0, votes };
}
