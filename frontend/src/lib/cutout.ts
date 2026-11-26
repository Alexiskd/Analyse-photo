import { fetchImage } from './api';
/**
 * Clé détourée composée dans le navigateur : la photo déjà chargée + le masque du serveur (PNG de quelques Ko,
 * à la taille de travail), agrandi à la taille de la photo. Évite de télécharger un PNG détouré de toute la photo.
 */
export async function composeCutout(photo: ImageBitmap, maskUrl: string): Promise<ImageBitmap> {
  const r = await fetchImage(maskUrl);
  if (!r.ok) throw new Error('Détourage impossible');
  const mask = await createImageBitmap(await r.blob());
  const { width: w, height: h } = photo;
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('Détourage impossible');
  ctx.drawImage(photo, 0, 0);
  // Ne garde de la photo que ce que couvre le masque (alpha lissé à l'agrandissement).
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(mask, 0, 0, w, h);
  mask.close();
  return createImageBitmap(canvas);
}
