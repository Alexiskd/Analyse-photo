/**
 * Échelle d'une page du catalogue des ébauches : pages A4 (210 × 297 mm), références imprimées en taille réelle.
 */
/** Côtés d'une page A4 (mm). */
const A4 = { petit: 210, grand: 297 };

/**
 * Échelle d'une page du catalogue, références imprimées en taille réelle :
 * - PDF rendu dans le navigateur : dimensions de la page en mm envoyées avec l'image (largeur ÷ px) ;
 * - sinon, image aux proportions d'une page A4 (√2 à 1 % près) : 210 mm sur le petit côté, 297 mm sur le grand.
 */
export function echellePage(w: number, h: number, pageMm?: { largeur: number; hauteur: number } | null): { mmPerPx: number; source: 'pdf' | 'a4' } | null {
  if (!(w > 0 && h > 0)) return null;
  if (pageMm && pageMm.largeur > 0 && pageMm.hauteur > 0 && Math.abs((pageMm.largeur / pageMm.hauteur) / (w / h) - 1) < 0.02) {
    return { mmPerPx: (pageMm.largeur / w + pageMm.hauteur / h) / 2, source: 'pdf' };
  }
  const petit = Math.min(w, h), grand = Math.max(w, h);
  if (Math.abs(grand / petit / Math.SQRT2 - 1) > 0.01) return null;
  return { mmPerPx: (A4.petit / petit + A4.grand / grand) / 2, source: 'a4' };
}
