/**
 * Lot 12 — type de clé (taillée / ébauche) décidé par une SIGNATURE, rendue avec le profil dense :
 *   0. creux validés ÷ 10 (lot 10)            4. surface retirée ÷ 100
 *   1. score moyen des creux validés          5. dents trouvées par l'outil « à cran » ÷ 10 (marches « dent »)
 *   2. profondeur max ÷ hauteur de lame       6. creux trouvés par l'outil « à cran » ÷ 10 (marches « creux »)
 *   3. écart-type des profondeurs ÷ hauteur   7. score du cran de butée (0 si estimé)
 * Règle : taillée à partir de 2 creux validés au score moyen ≥ 0,45 (le cran de butée pris pour un creux reste une
 * ébauche) ; le perceptron « type/taillee » (entrées = cette signature) décide dès 5 questionnaires appris.
 */
export const TYPE_SIG_FEATURES = ['creux validés', 'score des creux', 'profondeur max', 'écart-type des profondeurs', 'surface retirée', 'dents (outil à cran)', 'creux (outil à cran)', 'score du cran'];

const r3 = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0);

export interface TypeInput {
  creux: Array<{ depthPx: number; score?: number }>;
  bladeH: number;
  removedPercent: number;
  marches?: Array<{ kind: string }>;
  cranScore?: number | null;
}

export function typeSignature(t: TypeInput): number[] {
  const H = t.bladeH > 0 ? t.bladeH : 1;
  const d = t.creux.map((c) => c.depthPx / H);
  const mean = d.length ? d.reduce((a, b) => a + b, 0) / d.length : 0;
  const std = d.length ? Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / d.length) : 0;
  const scores = t.creux.map((c) => c.score ?? 0.5);
  const count = (k: string) => (t.marches ?? []).filter((m) => m.kind === k).length;
  return [
    r3(t.creux.length / 10),
    r3(scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0),
    r3(d.length ? Math.max(...d) : 0),
    r3(std),
    r3(t.removedPercent / 100),
    r3(count('dent') / 10),
    r3(count('creux') / 10),
    r3(t.cranScore ?? 0),
  ];
}

/** Règle fixe (probabilité « taillée ») à partir de la signature. */
export function typeRule(s: number[]): number {
  const n = Math.round(s[0] * 10), score = s[1], depth = s[2];
  if (n >= 2 && score >= 0.45) return Math.min(1, 0.6 + 0.1 * (n - 2) + 0.3 * Math.min(1, depth / 0.15));
  if (n >= 2) return 0.45;
  return n === 1 ? 0.2 : 0.05;
}

/** Signature de secours à partir des seules statistiques du profil (anciens appels « kind »). */
export function typeFromStats(k: { creux: number; depthMax: number; depthStd: number; nominal: number; removedPercent: number }): number[] {
  const H = k.nominal > 0 ? k.nominal : 1;
  return [r3(k.creux / 10), k.creux ? 0.6 : 0, r3(k.depthMax / H), r3(k.depthStd / H), r3(k.removedPercent / 100), 0, 0, 0];
}
