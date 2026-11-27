/**
 * Lot 10 — contrôle de chaque creux trouvé sur le profil dense (même principe que l'outil « à cran ») :
 * un vrai creux de taille est assez profond, assez large, bien fermé des deux côtés, aux flancs comparables ; une
 * entaille d'un pixel, une rayure, le biseau de la pointe ou l'épaulement mal placé n'ont pas ce profil.
 * Caractéristiques « creux » (6 valeurs) :
 *   0. profondeur ÷ hauteur de lame         3. symétrie des flancs (pente gauche ÷ pente droite, 0 → 1)
 *   1. largeur ÷ hauteur de lame            4. position le long de la lame (0 = cran, 1 = pointe)
 *   2. proéminence ÷ profondeur             5. pente moyenne des flancs (profondeur ÷ demi-largeur)
 * Score = règle fixe (0 → 1), mélangée à moitié au perceptron « creux/fiabilite » (entrées « creux ») dès qu'il a
 * appris ; un creux sous 0,35 est écarté (rendu à part, « écartés »).
 * « Forme de lame » (6 valeurs, sensibilité des creux) : hauteur de lame ÷ longueur, effilement et largeur du bout,
 * montée et position du cran, résidu du dos (descripteurs des outils 4, 5 et 6).
 */
export const CREUX_FEATURES = ['profondeur', 'largeur', 'proéminence', 'symétrie', 'position', 'pente'];
export const LAME_FEATURES = ['hauteur ÷ longueur', 'effilement du bout', 'largeur du bout', 'montée du cran', 'position du cran', 'résidu du dos'];

const r3 = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0);

export function creuxFeatures(c: { depth: number; width: number; prom: number; leftSlope: number; rightSlope: number; x: number }, bladeH: number, L: number): number[] {
  const H = bladeH > 0 ? bladeH : 1;
  const sym = c.leftSlope > 0 && c.rightSlope > 0 ? Math.min(c.leftSlope, c.rightSlope) / Math.max(c.leftSlope, c.rightSlope) : 0;
  return [r3(c.depth / H), r3(c.width / H), r3(c.depth > 0 ? Math.min(1, c.prom / c.depth) : 0), r3(sym), r3(L > 0 ? c.x / L : 0), r3(c.width > 0 ? c.depth / (c.width / 2) : 0)];
}

/** Règle fixe : profondeur ≥ 5 % de la lame, largeur 15 % → 250 %, bien fermé, flancs comparables. */
export function creuxRule(f: number[]): number {
  const [depth, width, prom, sym, pos] = f;
  let s = 0;
  s += Math.min(1, depth / 0.12) * 0.35;
  s += width >= 0.15 && width <= 2.5 ? 0.2 : 0;
  s += Math.min(1, prom / 0.8) * 0.25;
  s += sym * 0.15;
  s += pos > 0.02 && pos < 0.97 ? 0.05 : -0.2;
  return Math.max(0, Math.min(1, s));
}

/** Forme de lame (sensibilité des creux) à partir des descripteurs bout (outil 5), marche (outil 4) et dos (outil 6). */
export function lameDescriptor(bout?: number[] | null, marche?: number[] | null, dos?: number[] | null): number[] | null {
  if (!bout && !marche && !dos) return null;
  return [r3(dos?.[5] ?? 0), r3(bout?.[0] ?? 0), r3(bout?.[1] ?? 0), r3(marche?.[0] ?? 0), r3(marche?.[5] ?? 0), r3(dos?.[0] ?? 0)];
}
