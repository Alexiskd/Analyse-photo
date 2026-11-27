/**
 * Masque d'affichage de la clé détourée (taille de travail) :
 * - seule la clé est gardée (composante de la clé), les autres objets détourés (pièce, débris, reflets du support)
 *   sont retirés de l'affichage ;
 * - bord adouci sur 1 pixel (moyenne 3 × 3 aux seuls pixels de contour) : contour lisse une fois agrandi à la taille
 *   de la photo, sans halo. L'intérieur et le fond restent pleins (0 / 255) ; les mesures n'utilisent pas ce masque.
 */
import type { Segmentation } from '../mesure/segmentation';

export function displayAlpha(seg: Segmentation, componentId: number | null): Uint8Array {
  const { width: w, height: h, labels } = seg;
  const n = w * h;
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const l = labels[i];
    bin[i] = l && (componentId === null || l === componentId) ? 1 : 0;
  }
  const out = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const v = bin[i];
      // Pixel de contour : un voisin 4-connexe de l'autre classe.
      const edge =
        (x > 0 && bin[i - 1] !== v) || (x < w - 1 && bin[i + 1] !== v) || (y > 0 && bin[i - w] !== v) || (y < h - 1 && bin[i + w] !== v);
      if (!edge) {
        out[i] = v ? 255 : 0;
        continue;
      }
      let s = 0, k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          s += bin[yy * w + xx];
          k++;
        }
      }
      out[i] = Math.round((s / k) * 255);
    }
  }
  return out;
}
