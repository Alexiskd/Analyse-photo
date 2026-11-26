import { removeBackground } from '@imgly/background-removal';

/**
 * Détourage IA 100 % dans le navigateur (@imgly/background-removal : le modèle et le wasm sont
 * téléchargés au premier usage puis mis en cache par le navigateur). La photo ne quitte
 * jamais l'appareil : aucun appel au serveur.
 */
const toPngBlob = (photo: ImageBitmap): Promise<Blob> => {
  const { width: w, height: h } = photo;
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Détourage impossible');
    ctx.drawImage(photo, 0, 0);
    return canvas.convertToBlob({ type: 'image/png' });
  }
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Détourage impossible');
  ctx.drawImage(photo, 0, 0);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Détourage impossible'))), 'image/png'),
  );
};

/** Clé détourée par l'IA, directement dans le navigateur, en ImageBitmap prête à afficher. */
export async function composeCutout(photo: ImageBitmap): Promise<ImageBitmap> {
  const cut = await removeBackground(await toPngBlob(photo), { output: { format: 'image/png' } });
  return createImageBitmap(cut);
}

/** Clé détourée par l'IA en PNG téléchargeable (fond transparent). */
export async function cutoutPng(photo: ImageBitmap): Promise<Blob> {
  return removeBackground(await toPngBlob(photo), { output: { format: 'image/png' } });
}
