/**
 * Outil « double profil » : détecte la présence d'un second bord à dent. Le MÊME système de détection que sur le haut
 * de la clé (profil dense lissé, creux par proéminence, contrôle « creux ou pas ») est appliqué sur le bas de la lame ;
 * ses creux sont résumés en 8 caractéristiques, jugées par une règle puis par le perceptron « double/presence »
 * (questionnaire « Clé à double profil ? ») dès 3 réponses.
 */
export const DOUBLE_FEATURES = [
  'creux validés en bas (÷ 10)',
  'creux bas ÷ creux haut',
  'profondeur moyenne bas ÷ hauteur de lame',
  'score moyen des creux bas',
  'régularité de l’espacement bas',
  'étendue des creux bas ÷ longueur',
  'profondeur moyenne haut ÷ hauteur de lame',
  'écart du nombre de creux haut / bas',
];

interface CreuxLite {
  xBottomPx: number;
  depthPx: number;
  score?: number;
}

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Caractéristiques du second bord (bas) comparé au bord des entailles (haut). */
export function doubleFeatures(haut: CreuxLite[], bas: CreuxLite[], bladeH: number, lengthPx: number): number[] {
  const h = Math.max(1, bladeH), L = Math.max(1, lengthPx);
  const xs = bas.map((c) => c.xBottomPx).sort((a, b) => a - b);
  const gaps = xs.slice(1).map((x, i) => x - xs[i]);
  const gm = mean(gaps);
  const reg = gaps.length >= 2 && gm > 0 ? Math.max(0, 1 - Math.sqrt(mean(gaps.map((g) => (g - gm) ** 2))) / gm) : gaps.length === 1 ? 0.5 : 0;
  return [
    Math.min(1, bas.length / 10),
    haut.length ? Math.min(2, bas.length / haut.length) : bas.length ? 2 : 0,
    Math.min(1, mean(bas.map((c) => c.depthPx)) / h),
    mean(bas.map((c) => c.score ?? 0.5)),
    reg,
    xs.length >= 2 ? Math.min(1, (xs[xs.length - 1] - xs[0]) / L) : 0,
    Math.min(1, mean(haut.map((c) => c.depthPx)) / h),
    Math.abs(bas.length - haut.length) / Math.max(1, bas.length, haut.length),
  ].map(r3);
}

/** Règle de départ : au moins 2 creux validés en bas, assez profonds et étalés le long de la lame. */
export function doubleRule(f: number[]): number {
  const n = Math.round(f[0] * 10);
  if (n === 0) return 0.03;
  if (n === 1) return 0.2;
  // 2 creux ou plus : plus ils sont profonds, réguliers et étalés, plus c'est sûr.
  return r3(Math.min(0.97, 0.6 + 0.6 * f[2] + 0.1 * f[4] + 0.15 * f[5]));
}
