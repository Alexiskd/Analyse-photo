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

/**
 * Bord du détourage affiné par la même méthode que les repères (mi-niveau métal / fond) : dans une bande de ± 2 px
 * autour du contour, chaque pixel est rattaché à la clé ou au fond selon qu'il est plus proche du gris moyen du métal
 * voisin (cœur du masque) ou du fond voisin (hors masque), mesurés sur une fenêtre de 9 × 9. Le contour suit ainsi la
 * vraie limite de la clé, même si la gomme a débordé (halo, ombre douce) ou rogné (reflet) le bord. Sans contraste
 * local suffisant (< 15 niveaux), le pixel garde sa valeur. Renvoie le nombre de pixels changés.
 */
export function refineMaskEdges(mask: Uint8Array, gray: { data: Uint8Array; width: number; height: number }, w: number, h: number): number {
  const n = w * h;
  if (gray.width !== w || gray.height !== h) return 0;
  const g = gray.data;
  const dil = morphSq(mask, w, h, 2, true), ero = morphSq(mask, w, h, 2, false);
  const sIn = new Float64Array(n), cIn = new Float64Array(n), sOut = new Float64Array(n), cOut = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (ero[i]) { sIn[i] = g[i]; cIn[i] = 1; }
    else if (!dil[i]) { sOut[i] = g[i]; cOut[i] = 1; }
  }
  const R = 4;
  const [SI, CI, SO, CO] = [sIn, cIn, sOut, cOut].map((a) => boxSumF(a, w, h, R));
  let changed = 0;
  for (let i = 0; i < n; i++) {
    if (!(dil[i] && !ero[i])) continue;
    if (CI[i] < 3 || CO[i] < 3) continue;
    const mi = SI[i] / CI[i], mo = SO[i] / CO[i];
    if (Math.abs(mi - mo) < 15) continue;
    const v = Math.abs(g[i] - mi) < Math.abs(g[i] - mo) ? 1 : 0;
    if (v !== mask[i]) { mask[i] = v; changed++; }
  }
  return changed;
}

/** Dilatation / érosion carrée de rayon r (hors image : 0 en dilatation, 1 en érosion). */
function morphSq(src: Uint8Array, w: number, h: number, r: number, dilate: boolean): Uint8Array {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  const hit = (v: number) => (dilate ? v > 0 : v === 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let any = false;
      for (let k = -r; k <= r && !any; k++) {
        const xx = x + k;
        if (xx < 0 || xx >= w) { if (!dilate) any = true; continue; }
        if (hit(src[y * w + xx])) any = true;
      }
      tmp[y * w + x] = dilate ? (any ? 1 : 0) : (any ? 0 : 1);
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let any = false;
      for (let k = -r; k <= r && !any; k++) {
        const yy = y + k;
        if (yy < 0 || yy >= h) { if (!dilate) any = true; continue; }
        if (hit(tmp[yy * w + x])) any = true;
      }
      out[y * w + x] = dilate ? (any ? 1 : 0) : (any ? 0 : 1);
    }
  }
  return out;
}

/** Somme sur la fenêtre carrée de rayon r (image intégrale, bords tronqués). */
function boxSumF(src: Float64Array, w: number, h: number, r: number): Float64Array {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      out[y * w + x] = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
    }
  }
  return out;
}
