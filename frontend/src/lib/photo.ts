/**
 * Allègement de la photo dans le navigateur, avant l'envoi au serveur.
 *
 * Une photo de téléphone pèse souvent 4 à 12 Mo (HEIC/JPEG 12–48 Mpx) alors que le serveur la réduit de toute façon
 * à 2 000 px de côté (MAX_IMAGE_EDGE). On la réduit donc ici à la même taille et on la recompresse en JPEG
 * (qualité 0,88) : l'envoi est bien plus court, surtout en 4G, et le décodage côté serveur plus rapide.
 * L'orientation EXIF est appliquée par createImageBitmap. En cas d'échec (format non décodable par le
 * navigateur), la photo d'origine est envoyée telle quelle.
 */

/** Côté le plus long conservé : le même que le serveur (MAX_IMAGE_EDGE). */
const MAX_EDGE = 2000;
/** En dessous de ce poids, une photo JPEG déjà à la bonne taille est envoyée telle quelle. */
const SMALL_BYTES = 1.5 * 1024 * 1024;
/** Qualité JPEG de la photo recompressée. */
const QUALITY = 0.88;
/** Formats que le serveur (sharp) sait lire : les autres (HEIC d'iPhone…) sont toujours convertis en JPEG. */
const SERVER_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/tiff', 'image/avif'];

/** Décodage de secours par un élément <img> (Safari lit le HEIC ainsi quand createImageBitmap refuse). */
function decodeWithImg(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('décodage impossible')); };
    img.src = url;
  });
}

export async function shrinkPhoto(file: File): Promise<Blob> {
  const serverReadable = SERVER_TYPES.includes(file.type) && !/\.(heic|heif)$/i.test(file.name);
  try {
    let src: ImageBitmap | HTMLImageElement;
    try {
      src = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      src = await decodeWithImg(file);
    }
    const sw = src instanceof HTMLImageElement ? src.naturalWidth : src.width;
    const sh = src instanceof HTMLImageElement ? src.naturalHeight : src.height;
    const close = () => { if (!(src instanceof HTMLImageElement)) src.close(); };
    const k = Math.min(1, MAX_EDGE / Math.max(sw, sh));
    // Déjà petite et légère : rien à gagner.
    if (k === 1 && file.size <= SMALL_BYTES && file.type === 'image/jpeg') {
      close();
      return file;
    }
    const w = Math.max(1, Math.round(sw * k));
    const h = Math.max(1, Math.round(sh * k));
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) { close(); return file; }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    close();
    const blob = canvas instanceof HTMLCanvasElement
      ? await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', QUALITY))
      : await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
    if (!blob) return file;
    // Format illisible par le serveur (HEIC…) : toujours le JPEG. Sinon, la plus légère des deux.
    return !serverReadable || blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}
