/**
 * Code ébauche : empreinte de la forme d'une clé plate, faite pour rester la même quand la prise de vue change.
 *
 * Elle n'utilise que la silhouette détourée (ni couleurs, ni reflets, ni texte gravé : scanner, téléphone, fond clair
 * ou sombre donnent la même silhouette) et ne garde que des rapports qui ne bougent pas quand la photo change :
 * - rotation, position, taille de la clé dans la photo : tout est mesuré dans le repère de la clé (X tête → pointe) et
 *   divisé par la largeur de la tête ou la longueur de la clé ;
 * - recto / verso, dents en haut ou en bas : seules des largeurs et des écarts absolus au centre sont utilisés ;
 * - photo prise de biais (clé raccourcie dans un sens, tête qui paraît penchée) : chaque valeur est un rapport de deux
 *   longueurs prises dans le même sens (largeur ÷ largeur, position ÷ longueur), sauf la dernière (allongement), peu
 *   pondérée, et la tête est redressée avant d'être mesurée ;
 * - clé taillée ou ébauche vierge : la lame est ramenée à sa hauteur d'origine (les dents taillées ne comptent pas).
 *
 * Empreinte = 4 blocs : enveloppe de la tête et de l'épaulement (20 valeurs), décentrage de la tête (8), pointe (5),
 * allongement (1) ; l'enveloppe porte l'essentiel du poids. Deux empreintes se comparent par `distanceCode` (0 = identiques) ; le code affiché (« EB-… ») en est
 * un résumé lisible : deux prises de vue de la même ébauche donnent le même code ou un code voisin.
 */
import { Segmentation, keyFrame } from '../mesure/segmentation';

export interface CodeEbauche {
  /** Résumé lisible de l'empreinte, ex. « EB-7C4A2-91F3 ». */
  code: string;
  /** Empreinte complète (valeurs 0 → 1), comparée par distanceCode. */
  v: number[];
}

/** Taille des blocs : enveloppe, décentrage, pointe, allongement. */
export const CODE_BLOCS = [20, 8, 5, 1] as const;
/** Le décentrage et l'allongement bougent quand la photo est prise de biais : ils pèsent peu. */
const POIDS = [3, 0.3, 0.6, 0.3];
const N = CODE_BLOCS.reduce((a, b) => a + b, 0);

const percentile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] : NaN;
};

export function codeEbauche(seg: Segmentation): CodeEbauche | null {
  const f = keyFrame(seg);
  if (!f) return null;
  const { width: w, height: h, labels, scale } = seg;
  const [ux, uy] = f.u;
  const [nx, ny] = f.n;
  const ox = f.origin[0] * scale, oy = f.origin[1] * scale;
  const sMin = f.xMin * scale, L = (f.xMax - f.xMin) * scale;
  if (!(L > 40)) return null;
  const nb = Math.floor(L) + 1;
  const hi = new Float64Array(nb).fill(-Infinity), lo = new Float64Array(nb).fill(Infinity);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== f.componentId) continue;
      const s = (x - ox) * ux + (y - oy) * uy;
      const t = (x - ox) * nx + (y - oy) * ny;
      const k = Math.min(nb - 1, Math.max(0, Math.floor(s - sMin)));
      if (t > hi[k]) hi[k] = t;
      if (t < lo[k]) lo[k] = t;
    }
  // Lame : zone sans tête (50 → 88 % de la longueur). Hauteur d'origine = étendue robuste (les dents taillées, d'un
  // côté ou des deux, n'abaissent pas le 90e centile du bord).
  const bh: number[] = [], bl: number[] = [];
  for (let k = Math.floor(0.5 * nb); k < Math.floor(0.88 * nb); k++) {
    if (!Number.isFinite(hi[k])) continue;
    bh.push(hi[k]);
    bl.push(lo[k]);
  }
  const top = percentile(bh, 0.9), bottom = percentile(bl, 0.1);
  const H = top - bottom;
  if (!(H > 3)) return null;
  const centre = (top + bottom) / 2;
  // Photo de biais : la tête paraît penchée (son haut glisse vers un bout, son bas vers l'autre). Le glissement qui
  // rend le haut et le bas de la tête les plus symétriques est cherché, puis retiré : la tête est toujours décrite
  // « redressée », quel que soit le point de vue (et de la même façon pour une tête qui n'est pas symétrique).
  const fin = (k: number) => k >= 0 && k < nb && Number.isFinite(hi[k]);
  const kTete = Math.floor(0.6 * nb), dMax = Math.round(0.06 * nb);
  let glisse = 0, cout = Infinity;
  for (let d = -dMax; d <= dMax; d++) {
    let sum = 0, n = 0;
    for (let k = 0; k < kTete; k++) {
      if (!fin(k) || hi[k] - lo[k] <= 1.15 * H || !fin(k + d) || !fin(k - d)) continue;
      sum += Math.abs(hi[k + d] - centre - (centre - lo[k - d]));
      n++;
    }
    if (n < 8) continue;
    // Légère préférence pour « pas de glissement » : un bord bruité ne déclenche pas de correction.
    const c = sum / n + 0.002 * H * Math.abs(d);
    if (c < cout) [cout, glisse] = [c, d];
  }
  // Largeur et centre par colonne (tête redressée), moyennés sur ± 1 % de la longueur : bord flou ou crénelé lissé.
  const win = Math.max(1, Math.round(0.01 * nb));
  const at = (frac: number, redresse = true) => {
    const c = Math.round(frac * (nb - 1));
    const d = redresse ? glisse : 0;
    let ws = 0, cs = 0, n = 0;
    for (let k = Math.max(0, c - win); k <= Math.min(nb - 1, c + win); k++) {
      const a = fin(k + d) ? k + d : k, b = fin(k - d) ? k - d : k;
      if (!fin(a) || !fin(b)) continue;
      ws += hi[a] - lo[b];
      cs += (hi[a] + lo[b]) / 2;
      n++;
    }
    return n ? { w: ws / n, c: cs / n } : { w: 0, c: centre };
  };
  // Largeur de la tête : plus grande largeur sur les 60 premiers % (lissée).
  let Wmax = H;
  for (let i = 0; i <= 60; i++) Wmax = Math.max(Wmax, at(i / 100).w);
  const c01 = (x: number) => Math.max(0, Math.min(1, x));
  // 1) Enveloppe : largeur ÷ largeur de tête, de la tête à 60 % de la longueur. La lame compte pour sa hauteur d'origine
  //    (max(largeur, H)) : forme de la tête, sa longueur, l'épaulement et le rapport lame ÷ tête, sans les dents.
  const env = Array.from({ length: CODE_BLOCS[0] }, (_, j) => c01(Math.max(at((0.6 * (j + 0.5)) / CODE_BLOCS[0]).w, H) / Wmax));
  // 2) Décentrage de la tête par rapport à l'axe de la lame (valeur absolue : recto et verso donnent la même chose).
  const dec = Array.from({ length: CODE_BLOCS[1] }, (_, j) => {
    const p = at((0.5 * (j + 0.5)) / CODE_BLOCS[1]);
    return p.w > 1.15 * H ? c01((Math.abs(p.c - centre) / Wmax) * 2) : 0;
  });
  // 3) Pointe : largeur ÷ hauteur de lame sur les 10 derniers % (bornée à la hauteur d'origine).
  const tip = Array.from({ length: CODE_BLOCS[2] }, (_, j) => c01(Math.min(at(0.9 + (0.1 * (j + 0.5)) / CODE_BLOCS[2], false).w, H) / H));
  // 4) Allongement (largeur de tête ÷ longueur) : seul rapport entre les deux sens, sensible à une photo de biais.
  const all = [c01((Wmax / L) * 2)];
  const v = [...env, ...dec, ...tip, ...all].map((x) => Math.round(x * 1000) / 1000);
  return { code: resume(v), v };
}

/**
 * Code lisible : 7 chiffres hexadécimaux (16 niveaux chacun) — enveloppe résumée en 5 zones, lame ÷ tête, pointe
 * moyenne. Le décentrage et l'allongement, sensibles au point de vue, n'y entrent pas. Deux codes voisins (un chiffre
 * décalé d'un cran) sont la même ébauche.
 */
function resume(v: number[]): string {
  const env = v.slice(0, CODE_BLOCS[0]);
  const zone = (a: number, b: number) => env.slice(a, b).reduce((s, x) => s + x, 0) / (b - a);
  const tip = v.slice(CODE_BLOCS[0] + CODE_BLOCS[1], N - 1);
  const vals = [zone(0, 4), zone(4, 8), zone(8, 12), zone(12, 16), zone(16, 20), Math.min(...env), tip.reduce((s, x) => s + x, 0) / tip.length];
  const hex = vals.map((x) => Math.min(15, Math.max(0, Math.floor(x * 16))).toString(16).toUpperCase()).join('');
  return `EB-${hex.slice(0, 5)}-${hex.slice(5)}`;
}

/** Distance entre deux empreintes : écart moyen par bloc, pondéré (0 = identiques ; même ébauche : ≲ 0,03). */
export function distanceCode(a: number[] | null | undefined, b: number[] | null | undefined): number {
  if (!a || !b || a.length !== N || b.length !== N) return NaN;
  let off = 0, total = 0, ws = 0;
  CODE_BLOCS.forEach((n, bi) => {
    let s = 0;
    for (let i = off; i < off + n; i++) s += Math.abs(a[i] - b[i]);
    total += POIDS[bi] * (s / n);
    ws += POIDS[bi];
    off += n;
  });
  return Math.round((total / ws) * 10000) / 10000;
}

/** Ressemblance 0 → 100 % de deux empreintes (distance 0 → 100 %, 0,03 → 61 %, 0,06 → 37 %). */
export const ressemblanceCode = (d: number) => (Number.isFinite(d) ? Math.round(100 * Math.exp(-d / 0.06)) : 0);
