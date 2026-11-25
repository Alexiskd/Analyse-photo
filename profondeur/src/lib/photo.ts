import { toRaster } from './segment.ts';
import type { Raster } from './types.ts';

export interface Photo {
  name: string;
  canvas: HTMLCanvasElement;
  raster: Raster;
}

/** Charge une photo (orientation EXIF appliquée), réduite à `maxSide` px au plus pour garder un calcul rapide. */
export async function loadPhoto(file: Blob, name: string, maxSide = 2400): Promise<Photo> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k));
  const h = Math.max(1, Math.round(bmp.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D indisponible');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const { data } = ctx.getImageData(0, 0, w, h);
  return { name, canvas, raster: toRaster(data, w, h) };
}
