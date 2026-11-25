/**
 * Filtre de surface de la clé (dé-crénelage + débruitage du détourage), appliqué au masque de la gomme locale :
 * 1. Bouchage des trous intérieurs (reflets du métal, gravures sombres classés en fond) : toute zone de fond
 *    entourée par la clé et plus petite que 2 % de sa surface redevient de la clé (le trou d'anneau, plus grand, reste).
 * 2. Suppression des îlots isolés (poussières, grain du fond) : objets de moins de 0,5 % de la surface de la clé.
 * 3. Dé-crénelage du contour : flou gaussien (3 passes de moyenne 3×3) du masque puis seuil à 0,5 — les marches
 *    d'escalier et les dents d'un pixel disparaissent, les vrais angles (épaulement, pointe) restent.
 */
export interface SurfaceFilterReport {
  holesFilled: number;
  islandsRemoved: number;
  /** Pixels modifiés par le dé-crénelage (ajoutés + retirés). */
  smoothedPx: number;
}

/** Composantes 4-connexes des pixels de valeur `value`. */
function components(mask: Uint8Array, w: number, h: number, value: number) {
  const labels = new Int32Array(w * h);
  const areas: number[] = [0];
  const border: boolean[] = [false];
  const stack: number[] = [];
  let next = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== value || labels[i]) continue;
    next++;
    labels[i] = next;
    stack.push(i);
    let area = 0, touches = false;
    while (stack.length) {
      const p = stack.pop()!;
      area++;
      const x = p % w, y = (p - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
      if (x > 0 && mask[p - 1] === value && !labels[p - 1]) { labels[p - 1] = next; stack.push(p - 1); }
      if (x < w - 1 && mask[p + 1] === value && !labels[p + 1]) { labels[p + 1] = next; stack.push(p + 1); }
      if (y > 0 && mask[p - w] === value && !labels[p - w]) { labels[p - w] = next; stack.push(p - w); }
      if (y < h - 1 && mask[p + w] === value && !labels[p + w]) { labels[p + w] = next; stack.push(p + w); }
    }
    areas.push(area);
    border.push(touches);
  }
  return { labels, areas, border };
}

/** Moyenne 3×3 (bords répliqués). */
function blur3(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) tmp[r + x] = (src[r + Math.max(0, x - 1)] + src[r + x] + src[r + Math.min(w - 1, x + 1)]) / 3;
  }
  for (let y = 0; y < h; y++) {
    const up = Math.max(0, y - 1) * w, dn = Math.min(h - 1, y + 1) * w, r = y * w;
    for (let x = 0; x < w; x++) out[r + x] = (tmp[up + x] + tmp[r + x] + tmp[dn + x]) / 3;
  }
  return out;
}

/** Filtre le masque (0/1, taille de travail) en place ; renvoie ce qui a été corrigé. */
export function filterSurface(mask: Uint8Array, w: number, h: number): SurfaceFilterReport {
  let keyArea = 0;
  for (let i = 0; i < mask.length; i++) keyArea += mask[i];
  const report: SurfaceFilterReport = { holesFilled: 0, islandsRemoved: 0, smoothedPx: 0 };
  if (!keyArea) return report;
  // 1) Trous intérieurs.
  const bg = components(mask, w, h, 0);
  const holeMax = keyArea * 0.02;
  for (let i = 0; i < mask.length; i++) {
    const l = bg.labels[i];
    if (l && !bg.border[l] && bg.areas[l] <= holeMax) mask[i] = 1;
  }
  report.holesFilled = bg.areas.filter((a, l) => l > 0 && !bg.border[l] && a <= holeMax).length;
  // 2) Îlots.
  const fg = components(mask, w, h, 1);
  const islandMax = Math.max(20, keyArea * 0.005);
  for (let i = 0; i < mask.length; i++) {
    const l = fg.labels[i];
    if (l && fg.areas[l] < islandMax) mask[i] = 0;
  }
  report.islandsRemoved = fg.areas.filter((a, l) => l > 0 && a < islandMax).length;
  // 3) Dé-crénelage du contour.
  let f: Float32Array = Float32Array.from(mask);
  for (let k = 0; k < 3; k++) f = blur3(f, w, h);
  for (let i = 0; i < mask.length; i++) {
    const v = f[i] >= 0.5 ? 1 : 0;
    if (v !== mask[i]) { report.smoothedPx++; mask[i] = v; }
  }
  return report;
}
