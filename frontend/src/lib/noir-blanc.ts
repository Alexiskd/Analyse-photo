/**
 * Outil « Noir et blanc » : la clé repérée en blanc sur fond noir, son contour en cyan. Calculé dans le navigateur à
 * partir du masque du repérage (PNG à la taille de travail, alpha = clé), agrandi à la taille de la photo sans lissage
 * (le pixel du masque reste visible : on voit exactement ce que les outils utilisent).
 * superpose = true : le noir et blanc est posé en transparence (55 %) sur la photo.
 */
export function noirEtBlanc(photo: { width: number; height: number } & CanvasImageSource, masque: ImageBitmap, superpose: boolean): HTMLCanvasElement {
  const w = masque.width, h = masque.height;
  const m = document.createElement('canvas');
  m.width = w;
  m.height = h;
  const mc = m.getContext('2d', { willReadFrequently: true })!;
  mc.drawImage(masque, 0, 0);
  const src = mc.getImageData(0, 0, w, h).data;
  const cle = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) cle[i] = src[i * 4 + 3] >= 128 ? 1 : 0;
  const out = mc.createImageData(w, h);
  const d = out.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x, k = i * 4;
      // Contour : pixel de clé touchant le fond (ou le bord de l'image).
      const bord = cle[i] && (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !cle[i - 1] || !cle[i + 1] || !cle[i - w] || !cle[i + w]);
      const [r, g, b] = bord ? [0, 229, 255] : cle[i] ? [255, 255, 255] : [0, 0, 0];
      d[k] = r;
      d[k + 1] = g;
      d[k + 2] = b;
      d[k + 3] = 255;
    }
  mc.putImageData(out, 0, 0);
  const c = document.createElement('canvas');
  c.width = photo.width;
  c.height = photo.height;
  const cc = c.getContext('2d')!;
  if (superpose) {
    cc.drawImage(photo, 0, 0);
    cc.globalAlpha = 0.55;
  }
  cc.imageSmoothingEnabled = false;
  cc.drawImage(m, 0, 0, photo.width, photo.height);
  return c;
}
