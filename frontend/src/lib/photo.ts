/**
 * Outil 1 — préparation de la photo dans le navigateur, avant l'envoi au serveur.
 *
 * - Qualité : réduction à 2 000 px de côté (MAX_IMAGE_EDGE du serveur) par le redimensionnement natif haute qualité
 *   du navigateur (createImageBitmap resizeQuality « high »), sinon par divisions successives par 2 sur canvas
 *   (anti-crénelage : contours de la clé nets, sans escalier ni moiré). Orientation EXIF appliquée.
 * - Préparation du détourage (outil 2) : encodage WebP 0,92 (JPEG 0,92 si le navigateur ne sait pas encoder le WebP),
 *   moins d'artefacts de compression sur le contour de la clé et l'ombre qu'un JPEG 0,88 ; photo déjà à la taille
 *   et à l'orientation du serveur, qui la décode donc sans la recadrer ni la retourner.
 * - Vitesse : l'aperçu (ImageBitmap) est rendu tout de suite et réutilisé pour l'affichage : la photo n'est plus
 *   retéléchargée depuis le serveur après l'envoi.
 * - Petites photos (moins de 1 000 px de côté) : agrandies 2,5 × (1 600 px au plus) pour que les creux de la lame
 *   fassent plusieurs pixels ; les mesures en px sont alors celles de la photo agrandie.
 * Les pixels ne sont pas retouchés (ni contraste, ni netteté).
 */

/** Côté le plus long conservé : le même que le serveur (MAX_IMAGE_EDGE). */
const MAX_EDGE = 2000;
/** En dessous de ce poids, une photo JPEG déjà à la bonne taille est envoyée telle quelle. */
const SMALL_BYTES = 1.5 * 1024 * 1024;
/** Qualité de la photo recompressée (contours de la clé préservés pour le détourage). */
const QUALITY = 0.92;
/** Formats que le serveur (sharp) sait lire : les autres (HEIC d'iPhone…) sont toujours convertis. */
const SERVER_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/tiff', 'image/avif'];

export interface PreparedPhoto {
  /** Fichier envoyé au serveur. */
  blob: Blob;
  /** Aperçu affiché immédiatement (mêmes dimensions que la photo côté serveur). */
  preview: ImageBitmap | null;
  width: number;
  height: number;
  /** Détourage fait dans le navigateur (infos enregistrées en base avec le scan). */
  detourage?: Record<string, unknown> | null;
}

type Canvas = OffscreenCanvas | HTMLCanvasElement;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const makeCanvas = (w: number, h: number): Canvas =>
  typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });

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

/** En dessous de ce côté, la photo est agrandie (interpolation haute qualité) avant l'envoi. */
const SMALL_EDGE = 1000;
/** Côté visé pour une petite photo : 2,5 × son côté, entre SMALL_EDGE et 1 600 px. */
export const enlargedEdge = (m: number) => Math.min(1600, Math.max(SMALL_EDGE, Math.round(2.5 * m)));

/**
 * Dimensions d'arrivée : côté le plus long ≤ MAX_EDGE (arrondi comme le serveur). Une petite photo (photo de catalogue
 * de 400 à 800 px) est agrandie : sur une lame de 30 px de haut, les creux ne font que 1 à 3 px et passaient sous les
 * seuils du profil ; agrandie, le contour est suivi au sous-pixel et les creux ressortent.
 */
export const target = (sw: number, sh: number) => {
  const m = Math.max(sw, sh);
  const k = m < SMALL_EDGE && m > 0 ? enlargedEdge(m) / m : Math.min(1, MAX_EDGE / m);
  return { k, w: Math.max(1, Math.round(sw * k)), h: Math.max(1, Math.round(sh * k)) };
};

/** Réduction haute qualité par divisions successives par 2 (chaque passe moyenne 4 pixels : pas de crénelage). */
function stepDown(src: CanvasImageSource, sw: number, sh: number, w: number, h: number): Canvas {
  let cur: CanvasImageSource = src, cw = sw, ch = sh;
  while (cw / 2 >= w * 1.05 && ch / 2 >= h * 1.05) {
    const nw = Math.round(cw / 2), nh = Math.round(ch / 2);
    const c = makeCanvas(nw, nh);
    const x = c.getContext('2d') as Ctx;
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(cur, 0, 0, nw, nh);
    cur = c;
    cw = nw;
    ch = nh;
  }
  const out = makeCanvas(w, h);
  const x = out.getContext('2d') as Ctx;
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.drawImage(cur, 0, 0, w, h);
  return out;
}

async function encode(canvas: Canvas, type: string): Promise<Blob | null> {
  return canvas instanceof HTMLCanvasElement
    ? new Promise<Blob | null>((res) => canvas.toBlob(res, type, QUALITY))
    : canvas.convertToBlob({ type, quality: QUALITY }).catch(() => null);
}

/** Photo au fond déjà détouré : au moins 3 % de pixels transparents (échantillon de la photo réduite). */
function hasTransparency(canvas: Canvas, w: number, h: number): boolean {
  try {
    const ctx = canvas.getContext('2d') as Ctx;
    const { data } = ctx.getImageData(0, 0, w, h);
    let clear = 0, n = 0;
    for (let i = 3; i < data.length; i += 4 * 9) {
      n++;
      if (data[i] < 128) clear++;
    }
    return n > 0 && clear / n >= 0.03;
  } catch {
    return false;
  }
}

/** Taille d'origine (orientation EXIF appliquée) puis bitmap réduit haute qualité. */
async function decodeResized(file: File): Promise<{ bmp: ImageBitmap | null; canvas: Canvas | null; w: number; h: number; k: number }> {
  let full: ImageBitmap | HTMLImageElement;
  try {
    full = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    full = await decodeWithImg(file);
  }
  const sw = full instanceof HTMLImageElement ? full.naturalWidth : full.width;
  const sh = full instanceof HTMLImageElement ? full.naturalHeight : full.height;
  const { k, w, h } = target(sw, sh);
  if (k === 1) {
    if (full instanceof HTMLImageElement) {
      const c = makeCanvas(w, h);
      (c.getContext('2d') as Ctx).drawImage(full, 0, 0);
      return { bmp: await createImageBitmap(c), canvas: c, w, h, k };
    }
    return { bmp: full, canvas: null, w, h, k };
  }
  // Redimensionnement natif haute qualité (Chrome, Edge, Firefox) : rapide et sans crénelage.
  if (!(full instanceof HTMLImageElement)) {
    try {
      const bmp = await createImageBitmap(full, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
      full.close();
      if (bmp.width === w && bmp.height === h) return { bmp, canvas: null, w, h, k };
      bmp.close();
    } catch {
      /* navigateur sans resizeQuality : divisions successives */
    }
  }
  const canvas = stepDown(full, sw, sh, w, h);
  if (!(full instanceof HTMLImageElement)) full.close();
  return { bmp: await createImageBitmap(canvas), canvas, w, h, k };
}

/** Photo prête pour l'envoi (WebP / JPEG haute qualité) et son aperçu, affichable tout de suite. */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const serverReadable = SERVER_TYPES.includes(file.type) && !/\.(heic|heif)$/i.test(file.name);
  try {
    const { bmp, canvas: c0, w, h, k } = await decodeResized(file);
    // Déjà petite et légère : envoyée telle quelle, aperçu gardé.
    if (k === 1 && file.size <= SMALL_BYTES && file.type === 'image/jpeg') return { blob: file, preview: bmp, width: w, height: h };
    let canvas = c0;
    if (!canvas) {
      canvas = makeCanvas(w, h);
      (canvas.getContext('2d') as Ctx).drawImage(bmp!, 0, 0);
    }
    // Fond déjà détouré (transparence) : PNG, la transparence sert de détourage au serveur.
    const transparent = hasTransparency(canvas, w, h);
    // WebP si le navigateur sait l'encoder (Safari rend du PNG à la place : on passe alors au JPEG).
    let blob = transparent ? await encode(canvas, 'image/png') : await encode(canvas, 'image/webp');
    if (!transparent && (!blob || blob.type !== 'image/webp')) blob = await encode(canvas, 'image/jpeg');
    if (!blob) return { blob: file, preview: bmp, width: w, height: h };
    // Format illisible par le serveur (HEIC…) : toujours la photo préparée. Sinon, la plus légère des deux
    // (l'originale n'est gardée que si elle est déjà à la bonne taille).
    const keepOriginal = serverReadable && k === 1 && file.size <= blob.size;
    return { blob: keepOriginal ? file : blob, preview: bmp, width: w, height: h };
  } catch {
    return { blob: file, preview: null, width: 0, height: 0 };
  }
}

/** Compatibilité : seulement le fichier préparé. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  const p = await preparePhoto(file);
  p.preview?.close();
  return p.blob;
}
