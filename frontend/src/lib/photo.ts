/**
 * Allègement de la photo dans le navigateur, avant l'envoi au serveur.
 *
 * Une photo de téléphone pèse souvent 4 à 12 Mo (HEIC/JPEG 12–48 Mpx) alors que le serveur la réduit de toute façon
 * à 3 000 px de côté (MAX_IMAGE_EDGE). On la réduit donc ici à la même taille et on la recompresse en JPEG
 * (qualité 0,92) : l'envoi est bien plus court, surtout en 4G, et le décodage côté serveur plus rapide.
 * L'orientation EXIF est appliquée par createImageBitmap. En cas d'échec (format non décodable par le
 * navigateur), la photo d'origine est envoyée telle quelle.
 */

/** Côté le plus long conservé : le même que le serveur (MAX_IMAGE_EDGE). */
const MAX_EDGE = 3000;
/** En dessous de ce poids, une photo JPEG déjà à la bonne taille est envoyée telle quelle. */
const SMALL_BYTES = 1.5 * 1024 * 1024;
/** Qualité JPEG de la photo recompressée. */
const QUALITY = 0.92;

export async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
    // Déjà petite et légère : rien à gagner.
    if (k === 1 && file.size <= SMALL_BYTES && file.type === 'image/jpeg') {
      bmp.close();
      return file;
    }
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) { bmp.close(); return file; }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = canvas instanceof HTMLCanvasElement
      ? await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', QUALITY))
      : await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
    // On garde la plus légère des deux.
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}
