/**
 * Pyramide d'une image affichée : copies réduites ½, ¼, ⅛… préparées en arrière-plan (createImageBitmap, hors du
 * fil principal). Quand on dézoome, la visionneuse dessine la copie la plus petite qui garde au moins un pixel
 * d'image par pixel d'écran, au lieu de réduire la photo pleine taille à chaque image.
 */
type Level = { bmp: CanvasImageSource; width: number };

const cache = new WeakMap<object, Level[]>();
const pending = new WeakSet<object>();

/** Niveaux prêts (le 1er est l'image elle-même) ; lance leur préparation au premier appel, puis `onReady`. */
export function levelsOf(src: CanvasImageSource, width: number, height: number, onReady: () => void): Level[] {
  const key = src as object;
  const ready = cache.get(key);
  if (ready) return ready;
  const base: Level[] = [{ bmp: src, width }];
  if (!pending.has(key) && typeof createImageBitmap === 'function' && width > 1024) {
    pending.add(key);
    const sizes: number[] = [];
    for (let w = Math.round(width / 2); w >= 512; w = Math.round(w / 2)) sizes.push(w);
    Promise.all(
      sizes.map((w) =>
        createImageBitmap(src as ImageBitmapSource, { resizeWidth: w, resizeHeight: Math.max(1, Math.round((height * w) / width)), resizeQuality: 'high' })
          .then((bmp): Level | null => ({ bmp, width: w }))
          .catch((): Level | null => null),
      ),
    ).then((lv) => {
      cache.set(key, [...base, ...lv.filter((l): l is Level => !!l)]);
      onReady();
    });
  }
  return base;
}

/** Copie à dessiner pour `screenPx` pixels d'écran sur la largeur de la photo. */
export function pick(levels: Level[], screenPx: number): CanvasImageSource {
  let best = levels[0];
  for (const l of levels) if (l.width >= screenPx && l.width < best.width) best = l;
  return best.bmp;
}
