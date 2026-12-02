/**
 * Positionnement des deux bords parallèles de la lame : « dent la plus haute » (bord du haut) et « côté plat » (bord du
 * bas ; « bord à dent 2 » sur une clé à double profil). Avant, le haut était le maximum du profil et le bas le minimum
 * des pieds de repère : un seul pixel de trop (halo au-dessus d'une dent, reste d'ombre sous la lame) déplaçait la
 * ligne, et avec elle l'échelle Y et toutes les profondeurs. Dix sous-outils mesurent donc chaque bord de plusieurs
 * façons et repèrent le point isolé :
 *
 * Bord du haut                                   Bord du bas
 *  1. maximum du haut                             6. minimum du bas
 *  2. centile 98 du haut                          7. centile 2 du bas
 *  3. plateau du haut (plus long palier haut)     8. droite du dos (ou médiane du bas)
 *  4. sommet large le plus haut (vraie dent)      9. pointe isolée en bas (ombre, bavure)
 *  5. pic isolé en haut (halo, bavure)           10. parallélisme des deux bords
 *
 * Règle : la ligne reste sur le maximum (ou le minimum) — la dent la plus haute est bien le point le plus haut — sauf
 * si ce point est isolé (très peu de points à sa hauteur et nettement au-dessus du sommet large ou du plateau) : elle
 * passe alors sur la mesure robuste. Hauteurs en px le long de Y, dans le repère du profil dense (0 = axe X).
 */
import { droiteRobuste, sommets } from './horizontale';

export const BORDS_SOUS_OUTILS = [
  'maximum du haut',
  'centile 98 du haut',
  'plateau du haut',
  'sommet large le plus haut',
  'pic isolé en haut',
  'minimum du bas',
  'centile 2 du bas',
  'droite du dos',
  'pointe isolée en bas',
  'parallélisme des deux bords',
];

export interface NiveauxBords {
  /** Ligne « dent la plus haute » et ligne « côté plat » / « bord à dent 2 » (px le long de Y depuis l'axe X). */
  haut: number;
  bas: number;
  /** maximum / minimum : point extrême gardé ; robuste : point extrême isolé, mesure robuste retenue. */
  source: { haut: 'maximum' | 'robuste' | 'gabarit'; bas: 'minimum' | 'robuste' };
  /** Ligne du bas lue au sous-pixel (droite robuste des pieds du dos) : niveau, résidu moyen (px), pieds gardés. */
  sousPixel: { bas: number; residuPx: number; pieds: number } | null;
  /** Confiance 0 → 1 (bords sans point isolé, parallèles). */
  confiance: number;
  /** Les dix sous-outils, entre 0 et 1 : accord de chaque mesure avec la ligne retenue, et les notes 5, 9 et 10. */
  sousOutils: number[];
  /** Les mesures elles-mêmes (px) : [maximum, centile 98, plateau, sommet large] et [minimum, centile 2, dos]. */
  mesures: { haut: Array<number | null>; bas: Array<number | null> };
}

const c01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const centile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] : NaN;
};

/** Plus long palier (points de suite à moins de `tol` les uns des autres) parmi les points au-dessus de `seuil`. */
function plateau(v: number[], seuil: number, tol: number, minLen: number): number | null {
  let best: number[] = [], cur: number[] = [];
  for (const x of v) {
    if (x >= seuil && (!cur.length || Math.abs(x - cur[cur.length - 1]) <= tol)) cur.push(x);
    else {
      if (cur.length > best.length) best = cur;
      cur = x >= seuil ? [x] : [];
    }
  }
  if (cur.length > best.length) best = cur;
  return best.length >= minLen ? centile(best, 0.5) : null;
}

/** Sommet le plus haut qui a de la largeur : au moins `large` points à moins de `marge` sous lui, autour de lui. */
function sommetLarge(v: number[], prom: number, marge: number, large: number): number | null {
  const w = Math.max(2, Math.round(0.015 * v.length));
  let best: number | null = null;
  for (const i of sommets(v, prom, w)) {
    let n = 1;
    for (let j = i - 1; j >= 0 && v[j] >= v[i] - marge; j--) n++;
    for (let j = i + 1; j < v.length && v[j] >= v[i] - marge; j++) n++;
    if (n >= large && (best === null || v[i] > best)) best = v[i];
  }
  return best;
}

/**
 * Niveaux des deux bords. `hauteurs` : haut de chaque repère du profil dense (du cran à la pointe) ; `bases` : pied de
 * chaque repère ; `bladeH` : hauteur de lame ; `dosT` : droite du dos (clé à un profil) ; `double` : le bas est un bord à
 * dent (la mesure robuste du bas est alors son sommet large le plus bas).
 */
export function niveauxBords(hauteurs: number[], bases: number[], o: { bladeH: number; dosT?: number | null; double?: boolean; hautGabarit?: number | null }): NiveauxBords | null {
  const n = Math.min(hauteurs.length, bases.length);
  if (n < 3 || !(o.bladeH > 0)) return null;
  // Hors de la zone du cran (6 % après la butée : retombée de l'épaulement) et du biseau de la pointe (3 %).
  const i0 = Math.min(n - 1, Math.ceil(n * 0.06)), i1 = Math.max(i0 + 1, Math.floor(n * 0.97));
  // Le bas est lu sur la lame seulement : la tête, plus large, descend sous le dos et tirait le « minimum » vers elle.
  const H = hauteurs.slice(i0, i1), B = bases.slice(i0, i1);
  const marge = 0.03 * o.bladeH, appui = Math.max(3, Math.round(0.012 * n));

  // Bord du haut.
  const max = Math.max(...H), p98 = centile(H, 0.98);
  const pl = plateau(H, centile(H, 0.9) - 0.04 * o.bladeH, 0.012 * o.bladeH + 0.5, Math.max(3, Math.round(0.02 * n)));
  const sl = sommetLarge(H, marge, marge, appui);
  const robusteHaut = Math.max(sl ?? -Infinity, pl ?? -Infinity);
  const rh = Number.isFinite(robusteHaut) ? robusteHaut : p98;
  // Point isolé : très peu de points à sa hauteur (1 → note 1, « appui » points → 0,2) et nettement au-dessus du reste.
  const isoleHaut = c01(1 - (H.filter((x) => x >= max - marge).length - 1) / appui) * c01((max - rh) / (0.04 * o.bladeH));
  const hautMesure = isoleHaut >= 0.5 ? rh : max;
  // Gabarit du catalogue : haut de l'ébauche non taillée, gardé s'il reste à moins de 10 % de hauteur de lame du haut
  // mesuré (une clé taillée a perdu de la matière sous lui ; un écart plus grand trahit un gabarit mal posé).
  const g = o.hautGabarit;
  const parGabarit = g !== null && g !== undefined && Number.isFinite(g) && Math.abs(g - hautMesure) <= 0.1 * o.bladeH;
  const haut = parGabarit ? g! : hautMesure;

  // Bord du bas (plus petit = plus bas).
  const min = Math.min(...B), p2 = centile(B, 0.02);
  const dos = o.dosT ?? centile(B, 0.5);
  const slBas = o.double ? sommetLarge(B.map((x) => -x), marge, marge, appui) : null;
  // Un profil : mesure robuste = droite du dos (ou médiane des pieds de la lame).
  const rb = o.double ? (slBas !== null ? -slBas : p2) : dos;
  const isoleBas = c01(1 - (B.filter((x) => x <= min + marge).length - 1) / appui) * c01((rb - min) / (0.04 * o.bladeH));
  // Un profil : le côté bas est le dos, bord droit — sa droite (ou la médiane des pieds) l'emporte sur le minimum dès
  // que celui-ci s'en écarte de plus de 3 % de la hauteur de lame (ombre, flou d'un agrandissement, bavure).
  const basPixel = !o.double && dos - min > marge ? rb : isoleBas >= 0.5 ? rb : min;
  // Lecture au sous-pixel (un profil) : le dos est une droite. Ses pieds, mesurés repère par repère sur la photo en
  // pleine résolution, sont ajustés par une droite robuste (points d'ombre ou de bavure écartés) ; la ligne du bas passe
  // à la hauteur moyenne de cette droite sur la lame. Une centaine de pieds moyennés donnent le bord à quelques
  // centièmes de pixel près, là où le minimum ou la médiane gardent le pas de lecture d'un seul pied. Gardée seulement
  // si la droite est nette (résidu < 0,6 px, au moins 60 % des pieds) et à moins de 3 % de hauteur de lame du niveau choisi.
  const dosLigne = !o.double ? droiteRobuste(B.map((_, i) => i), B, 0.75) : null;
  const dosMoyen = dosLigne ? dosLigne.a + (dosLigne.b * (B.length - 1)) / 2 : NaN;
  const sousPixel = !!dosLigne && dosLigne.residu < 0.6 && dosLigne.gardes >= 0.6 * B.length && Math.abs(dosMoyen - basPixel) <= marge;
  const bas = sousPixel ? dosMoyen : basPixel;

  // Parallélisme : pente de la droite des points hauts contre celle du bas (1° d'écart → note 0,37).
  const xs = H.map((_, i) => i);
  const hautPts = xs.filter((i) => H[i] >= haut - 2 * marge);
  const dh = droiteRobuste(hautPts, hautPts.map((i) => H[i]), 0.75);
  const db = droiteRobuste(B.map((_, i) => i), B, 0.75);
  const ecartDeg = dh && db && hautPts.length >= 6 ? Math.abs((Math.atan(dh.b) - Math.atan(db.b)) * 180) / Math.PI : 0;
  const parallele = c01(Math.exp(-ecartDeg));

  const accord = (v: number | null, ref: number) => (v === null ? 0.5 : c01(1 - Math.abs(v - ref) / (0.1 * o.bladeH)));
  return {
    haut: r2(haut),
    bas: r2(bas),
    source: { haut: parGabarit ? 'gabarit' : isoleHaut >= 0.5 ? 'robuste' : 'maximum', bas: basPixel === min ? 'minimum' : 'robuste' },
    sousPixel: sousPixel ? { bas: r3(dosMoyen), residuPx: r3(dosLigne!.residu), pieds: dosLigne!.gardes } : null,
    confiance: r3((1 - 0.4 * isoleHaut - 0.4 * isoleBas) * (0.8 + 0.2 * parallele)),
    sousOutils: [accord(max, haut), accord(p98, haut), accord(pl, haut), accord(sl, haut), isoleHaut, accord(min, bas), accord(p2, bas), accord(dos, bas), isoleBas, parallele].map(r3),
    mesures: { haut: [max, p98, pl, sl].map((v) => (v === null ? null : r2(v))), bas: [min, p2, dos].map((v) => r2(v)) },
  };
}
