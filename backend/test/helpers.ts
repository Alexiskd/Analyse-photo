/**
 * Aide de test : masque d'une photo synthétique (clé plus sombre que le fond clair).
 */
import { rgbToGray } from '../src/analysis/mesure/vision';

/** Masque alpha (0 / 255) : pixels nettement plus sombres que le fond clair des photos de test. */
export function maskOf(rgb: Uint8Array, w: number, h: number, threshold = 140): Uint8Array {
  const g = rgbToGray(rgb, w, h).data;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = g[i] < threshold ? 255 : 0;
  return a;
}
