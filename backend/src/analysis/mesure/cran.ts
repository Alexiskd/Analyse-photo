/**
 * Outil interne « à cran » : différencie le CRAN DE BUTÉE (épaulement tête → lame) d'une DENT (ou d'un creux).
 *
 * Sur le profil du haut de la clé (côté entailles, une colonne par pixel de travail le long de X, de la tête vers
 * la pointe), chaque marche montante vers la tête est un candidat. Une dent remonte vers le haut nominal de la lame
 * puis redescend aussitôt ; le cran, lui, reste nettement au-dessus de la lame sur toute la tête, et la lame qui
 * suit reste au niveau nominal (jamais au-dessus). Caractéristiques de chaque marche (« marche », 6 valeurs) :
 *   0. montée   : hauteur médiane côté tête au-dessus du haut nominal (÷ hauteur de lame) ;
 *   1. tenue    : part des colonnes côté tête nettement au-dessus du haut nominal (≥ 20 % de la hauteur de lame) ;
 *   2. lame     : écart du côté pointe au haut nominal (÷ hauteur de lame, 0 = lame au niveau nominal) ;
 *   3. raideur  : plus grand saut entre deux colonnes voisines autour de la marche (÷ hauteur de lame) ;
 *   4. dos      : la tête déborde aussi sous la lame (bas de la clé plus bas côté tête, ÷ hauteur de lame) ;
 *   5. position : position de la marche le long de la clé (0 = bout de la tête, 1 = pointe).
 * Score = règle fixe (0 → 1), mélangée à moitié au perceptron « cran/est-cran » dès qu'il a appris.
 */
export const MARCHE_FEATURES = ['montée', 'tenue', 'lame', 'raideur', 'dos', 'position'];

export type MarcheKind = 'cran' | 'dent' | 'creux';

export interface Marche {
  /** Colonne (index) de la marche : premier pixel côté pointe. */
  k: number;
  features: number[];
  /** Score « cran de butée » 0 → 1. */
  score: number;
  kind: MarcheKind;
}

const median = (v: number[]) => {
  const s = v.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const clamp = (v: number, lo = -2, hi = 2) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Règle fixe : un cran se tient haut côté tête et laisse une lame au niveau nominal côté pointe. */
export function ruleScore(f: number[]): number {
  const [rise, hold, blade, steep, , pos] = f;
  let s = 0;
  s += Math.min(1, Math.max(0, rise / 0.4)) * 0.35;
  s += Math.max(0, (hold - 0.5) / 0.5) * 0.35;
  s += Math.max(0, 1 - Math.abs(blade) / 0.35) * 0.15;
  s += Math.min(1, steep / 0.3) * 0.1;
  // Le cran est du côté tête (entre 5 % et 70 % de la longueur).
  s += pos > 0.05 && pos < 0.7 ? 0.05 : -0.3;
  return Math.max(0, Math.min(1, s));
}

/**
 * Marches du profil du haut (hi) et du bas (lo) de la clé, classées cran / dent / creux.
 * `top` : haut nominal de la lame ; `H` : hauteur de lame. `scorer` : perceptron « cran/est-cran » (null s'il n'a
 * rien appris).
 */
export function marches(hi: Float64Array, lo: Float64Array, nb: number, top: number, H: number, scorer?: (f: number[]) => number | null): Marche[] {
  if (!(H > 2) || nb < 20) return [];
  const win = Math.max(3, Math.round(0.05 * nb));
  const bottom = median(Array.from(lo.subarray(Math.floor(0.5 * nb), Math.floor(0.88 * nb))));
  const out: Marche[] = [];
  let last = -Infinity;
  for (let k = Math.floor(0.03 * nb) + 1; k < Math.floor(0.9 * nb); k++) {
    const a = hi[k - 1], b = hi[k];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    // Marche montante vers la tête : la colonne côté tête est plus haute d'au moins 8 % de la hauteur de lame.
    if (a - b < 0.08 * H || k - last < win / 2) continue;
    last = k;
    const head = Array.from(hi.subarray(Math.max(0, k - win), k));
    const tail = Array.from(hi.subarray(k, Math.min(nb, k + win)));
    const headLo = Array.from(lo.subarray(Math.max(0, k - win), k));
    let steep = 0;
    for (let j = Math.max(1, k - 2); j <= Math.min(nb - 1, k + 2); j++) if (Number.isFinite(hi[j - 1]) && Number.isFinite(hi[j])) steep = Math.max(steep, hi[j - 1] - hi[j]);
    const features = [
      r3(clamp((median(head) - top) / H)),
      r3(head.length ? head.filter((v) => v > top + 0.2 * H).length / head.length : 0),
      r3(clamp((median(tail) - top) / H)),
      r3(clamp(steep / H)),
      r3(clamp((bottom - median(headLo)) / H)),
      r3(k / nb),
    ];
    const rule = ruleScore(features);
    const p = scorer?.(features) ?? null;
    const score = r3(p === null ? rule : 0.5 * rule + 0.5 * p);
    // Une dent revient au niveau nominal côté tête (pas de tenue) ; un creux laisse le côté pointe bien plus bas.
    const kind: MarcheKind = score >= 0.5 ? 'cran' : features[2] < -0.25 ? 'creux' : 'dent';
    out.push({ k, features, score, kind });
  }
  return out;
}

/** Meilleure marche « cran » (score le plus haut ; à égalité, la plus proche de la pointe), ou null. */
export function bestCran(list: Marche[]): Marche | null {
  let best: Marche | null = null;
  for (const m of list) if (m.kind === 'cran' && (!best || m.score > best.score + 1e-9 || (Math.abs(m.score - best.score) < 1e-9 && m.k > best.k))) best = m;
  return best;
}
