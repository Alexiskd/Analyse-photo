import { segment } from '../src/analysis/mesure/segmentation';
import type { FaceInput } from '../src/analysis/identification/ocr';

/**
 * Photo synthétique d'une clé (tête ronde percée à gauche, lame à droite) de couleur unie sur fond gris, et son
 * détourage. Sert aux tests des images du contour.
 */
export function segmentKey(width = 640, height = 360): FaceInput {
  const rgb = new Uint8Array(width * height * 3).fill(200);
  const alpha = new Uint8Array(width * height);
  const cy = height / 2;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const tete = (x - 150) ** 2 + (y - cy) ** 2 <= 85 ** 2 && (x - 120) ** 2 + (y - cy) ** 2 > 18 ** 2;
      const lame = x >= 200 && x <= 560 && Math.abs(y - cy) <= 28 - Math.max(0, x - 520) * 0.5;
      if (!tete && !lame) continue;
      const i = y * width + x;
      alpha[i] = 255;
      rgb[i * 3] = 120;
      rgb[i * 3 + 1] = 110;
      rgb[i * 3 + 2] = 90;
    }
  return { face: 'recto', rgb, width, height, seg: segment(alpha, width, height) };
}
