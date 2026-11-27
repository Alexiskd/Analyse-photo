/**
 * Images du contour de l'ébauche envoyées aux services de reconnaissance : la clé détourée sur fond blanc (Google Cloud
 * Vision cherche les images qui lui ressemblent) et sa silhouette pleine, sans aucun détail intérieur (Claude identifie
 * par la forme seule : aucun texte gravé n'est visible). Les deux sont recadrées sur la clé et redressées, lame à
 * l'horizontale, tête à gauche. Le découpage des pixels est pur (testable sans sharp).
 */
import sharp from 'sharp';
import type { MesuresContour } from './claude-vision';
import { FaceInput, cropBox } from './ocr';
import { levelAngle } from './ocr-text';

/** Couleur de la silhouette (gris très sombre) et du fond (blanc). */
const SOMBRE = 28;
const FOND = 255;

export interface ContourBrut {
  width: number;
  height: number;
  /** Clé détourée sur fond blanc, RGB. */
  photo: Buffer;
  /** Silhouette pleine sur fond blanc, RGB. */
  silhouette: Buffer;
  /** Angle (degrés, sens horaire) qui met la lame à l'horizontale, tête à gauche. */
  angle: number;
  mesures: MesuresContour | null;
}

/** Recadre la photo sur la clé et sépare la clé du fond d'après le détourage ; null si la clé n'est pas détourée. */
export function contourBrut(input: FaceInput, mmPerPx: number | null = null): ContourBrut | null {
  const box = cropBox(input);
  if (!box || box.cw < 8 || box.ch < 8) return null;
  const { frame, blank, left, top, cw, ch } = box;
  const { seg, rgb, width } = input;
  const photo = Buffer.alloc(cw * ch * 3, FOND);
  const silhouette = Buffer.alloc(cw * ch * 3, FOND);
  // Colonne de la segmentation (taille de travail) de chaque colonne du recadrage.
  const sx = new Int32Array(cw);
  for (let x = 0; x < cw; x++) sx[x] = Math.min(seg.width - 1, Math.max(0, Math.round((left + x + 0.5) * seg.scale - 0.5)));
  let n = 0;
  for (let y = 0; y < ch; y++) {
    const row = Math.min(seg.height - 1, Math.max(0, Math.round((top + y + 0.5) * seg.scale - 0.5))) * seg.width;
    for (let x = 0; x < cw; x++) {
      if (seg.labels[row + sx[x]] !== frame.componentId) continue;
      const o = (y * cw + x) * 3, i = ((top + y) * width + left + x) * 3;
      photo[o] = rgb[i];
      photo[o + 1] = rgb[i + 1];
      photo[o + 2] = rgb[i + 2];
      silhouette[o] = silhouette[o + 1] = silhouette[o + 2] = SOMBRE;
      n++;
    }
  }
  if (n < 50) return null;
  const d = blank.dimensions;
  const mesures: MesuresContour | null =
    d.bladeWidthPx > 0 && d.lengthPx > 0
      ? {
          longueurSurLame: d.lengthPx / d.bladeWidthPx,
          teteSurLame: d.headWidthPx / d.bladeWidthPx,
          lameSurLongueur: d.bladeLengthPx / d.lengthPx,
          longueurMm: mmPerPx ? d.lengthPx * mmPerPx : null,
          largeurLameMm: mmPerPx ? d.bladeWidthPx * mmPerPx : null,
        }
      : null;
  return { width: cw, height: ch, photo, silhouette, angle: levelAngle(frame.u), mesures };
}

export interface ContourImages {
  /** Clé détourée sur fond blanc (JPEG, 1200 px au plus) : pour la recherche d'images ressemblantes. */
  photo: Buffer;
  /** Silhouette pleine (PNG, 1000 px au plus) : pour la reconnaissance par la forme seule. */
  silhouette: Buffer;
  mesures: MesuresContour | null;
}

/** Les deux images du contour, redressées et encodées ; null si la clé n'est pas détourée. */
export async function contourImages(input: FaceInput, mmPerPx: number | null = null): Promise<ContourImages | null> {
  const b = contourBrut(input, mmPerPx);
  if (!b) return null;
  const raw = { raw: { width: b.width, height: b.height, channels: 3 as const } };
  const blanc = { r: FOND, g: FOND, b: FOND };
  const [photo, silhouette] = await Promise.all([
    sharp(b.photo, raw).rotate(b.angle, { background: blanc }).resize({ width: 1200, height: 1200, fit: 'inside' }).jpeg({ quality: 88 }).toBuffer(),
    sharp(b.silhouette, raw).rotate(b.angle, { background: blanc }).resize({ width: 1000, height: 1000, fit: 'inside' }).grayscale().png({ compressionLevel: 9 }).toBuffer(),
  ]);
  return { photo, silhouette, mesures: b.mesures };
}
