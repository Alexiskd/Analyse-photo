/**
 * Gomme de fond locale, sans IA (« background eraser »).
 *
 * 1. Modèle du fond : la photo est découpée en tuiles ; la couleur médiane des tuiles de fond est
 *    ajustée par une surface quadratique par canal (éclairage non uniforme, vignettage). Les tuiles
 *    qui s'en écartent (clé, bande sombre, objets) sont rejetées par itérations successives.
 * 2. Classement de chaque pixel par rapport au fond attendu à cet endroit :
 *    - teinte nettement différente (chromaticité > 0,065) → objet (laiton, nickel chaud) ;
 *    - nettement plus clair que le fond → objet (reflet du métal) ;
 *    - très sombre (< ×0,25) → objet ;
 *    - plus sombre, ou teinte un peu différente → ombre OU métal : objet seulement s'il est texturé
 *      (écart-type local > 6 ; l'ombre et le papier sont lisses) ;
 *    - sinon → fond (l'ombre portée lisse reste donc du fond).
 * 3. Nettoyage : fermeture, remplissage des trous (le métal uniforme entre deux contours), ouverture.
 */
import { Gray, canny, medianBlur5, resizeArea, sobel } from '../mesure/vision';

export interface EraserResult {
  /** Masque objet (0/1) à la taille de travail. */
  mask: Uint8Array;
  gray: Gray;
  edges: Uint8Array;
  /** Couleur de fond attendue au centre de la photo. */
  background: [number, number, number];
  /** Couleur de fond attendue en (x, y) (modèle local), pour le moteur de texture. */
  bgAt: (x: number, y: number) => [number, number, number];
}

export interface EraserOptions {
  /** Écart de chromaticité (somme |Δr|+|Δg|+|Δb|) au-delà duquel un pixel est de l'objet. */
  chroma?: number;
  /** Rapport de luminosité au-delà duquel un pixel plus clair que le fond est de l'objet. */
  brighter?: number;
  /** Écart-type local (gris) au-delà duquel un pixel sombre est texturé (métal). */
  texture?: number;
}

/** Résout A·x = b (6×6) par élimination de Gauss avec pivot partiel. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-9) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

const basis = (x: number, y: number) => [1, x, y, x * x, x * y, y * y];

/** Surface quadratique de fond par canal, ajustée sur les médianes des tuiles de fond. */
export function backgroundModel(R: Uint8Array, G: Uint8Array, B: Uint8Array, w: number, h: number) {
  const tile = Math.max(8, Math.round(Math.min(w, h) / 24));
  const tiles: Array<{ x: number; y: number; c: [number, number, number] }> = [];
  const med = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  for (let ty = 0; ty + tile <= h; ty += tile) {
    for (let tx = 0; tx + tile <= w; tx += tile) {
      const r: number[] = [], g: number[] = [], b: number[] = [];
      for (let y = ty; y < ty + tile; y += 2) for (let x = tx; x < tx + tile; x += 2) {
        const i = y * w + x;
        r.push(R[i]); g.push(G[i]); b.push(B[i]);
      }
      tiles.push({ x: (tx + tile / 2) / w - 0.5, y: (ty + tile / 2) / h - 0.5, c: [med(r), med(g), med(b)] });
    }
  }
  // Départ : tuiles proches de la luminosité médiane ; puis ajustement / rejet des écarts.
  const lum = (c: number[]) => c[0] + c[1] + c[2];
  const mL = med(tiles.map((t) => lum(t.c)));
  let keep = tiles.map((t) => Math.abs(lum(t.c) - mL) < 0.2 * mL);
  let coef: number[][] = [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]];
  coef.forEach((c, k) => (c[0] = med(tiles.map((t) => t.c[k]))));
  const at = (cf: number[], x: number, y: number) => basis(x, y).reduce((s, v, j) => s + v * cf[j], 0);
  for (let it = 0; it < 4; it++) {
    const used = tiles.filter((_, i) => keep[i]);
    if (used.length < 8) break;
    coef = [0, 1, 2].map((k) => {
      const A = Array.from({ length: 6 }, () => new Array(6).fill(0));
      const bb = new Array(6).fill(0);
      for (const t of used) {
        const f = basis(t.x, t.y);
        for (let a = 0; a < 6; a++) {
          bb[a] += f[a] * t.c[k];
          for (let c = 0; c < 6; c++) A[a][c] += f[a] * f[c];
        }
      }
      return solve(A, bb) ?? coef[k];
    });
    // Rejet : écart de luminosité > 10 % ou de teinte > 0,02 par rapport à la surface.
    keep = tiles.map((t) => {
      const e = [0, 1, 2].map((k) => at(coef[k], t.x, t.y));
      const le = lum(e) || 1;
      const lt = lum(t.c) || 1;
      const dc = Math.abs(t.c[0] / lt - e[0] / le) + Math.abs(t.c[1] / lt - e[1] / le) + Math.abs(t.c[2] / lt - e[2] / le);
      return Math.abs(lt / le - 1) < 0.1 && dc < 0.02;
    });
  }
  return (x: number, y: number): [number, number, number] => {
    const nx = x / w - 0.5, ny = y / h - 0.5;
    return [at(coef[0], nx, ny), at(coef[1], nx, ny), at(coef[2], nx, ny)];
  };
}

/**
 * Modèle de fond LOCAL : couleur médiane par tuile, tuiles « fond » = même teinte que le fond global et
 * luminosité proche de la médiane de leurs voisines (7×7 tuiles) ; les autres tuiles (clé, objets)
 * prennent la couleur des tuiles de fond voisines. Interpolation bilinéaire entre centres de tuiles.
 * Suit les reflets et dégradés forts (fond brillant, similicuir) qu'une surface quadratique ne suit pas.
 * Renvoie aussi le masque des tuiles de fond (pour les statistiques du fond).
 */
export function localBackgroundModel(R: Uint8Array, G: Uint8Array, B: Uint8Array, w: number, h: number) {
  const tile = Math.max(8, Math.round(Math.min(w, h) / 24));
  const gw = Math.max(1, Math.floor(w / tile)), gh = Math.max(1, Math.floor(h / tile));
  const med = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0);
  const C: Array<[number, number, number]> = [];
  for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
    const r: number[] = [], g: number[] = [], b: number[] = [];
    for (let y = ty * tile; y < (ty + 1) * tile; y += 2) for (let x = tx * tile; x < (tx + 1) * tile; x += 2) {
      const i = y * w + x;
      r.push(R[i]); g.push(G[i]); b.push(B[i]);
    }
    C.push([med(r), med(g), med(b)]);
  }
  const lum = (c: number[]) => c[0] + c[1] + c[2] + 1;
  const chroma = (c: number[]) => [c[0] / lum(c), c[1] / lum(c), c[2] / lum(c)];
  // Teinte du fond : médiane des tuiles (le fond est majoritaire).
  const ch = C.map(chroma);
  const gc = [0, 1, 2].map((k) => med(ch.map((c) => c[k])));
  // Reflet proche de la saturation : un canal plafonne à 255 avant les autres, la teinte dérive (tolérance doublée).
  const cand = ch.map((c, k) => Math.abs(c[0] - gc[0]) + Math.abs(c[1] - gc[1]) + Math.abs(c[2] - gc[2]) < (Math.max(...C[k]) >= 170 ? 0.08 : 0.04));
  // Départ : tuiles de la teinte du fond, proches de la luminosité médiane ET de leurs voisines (graines sûres).
  const gl = med(C.map(lum));
  let isBg = cand.map((c, k) => c && Math.abs(lum(C[k]) / gl - 1) < 0.2);
  // Croissance tuile par tuile : une tuile rejoint le fond si une voisine directe de fond a presque la
  // même luminosité (±12 %) — un dégradé ou un reflet est suivi pas à pas, la rupture nette de la clé
  // (ou une tuile à moitié couverte par la clé) arrête la croissance.
  for (let it = 0; it < gw + gh; it++) {
    let changed = false;
    const next = isBg.slice();
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      const k = ty * gw + tx;
      if (isBg[k] || !cand[k]) continue;
      for (let dy = -1; dy <= 1 && !next[k]; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = ty + dy, xx = tx + dx;
        if ((!dx && !dy) || yy < 0 || xx < 0 || yy >= gh || xx >= gw) continue;
        const j = yy * gw + xx;
        if (isBg[j] && Math.abs(lum(C[k]) / lum(C[j]) - 1) < 0.12) { next[k] = true; changed = true; break; }
      }
    }
    isBg = next;
    if (!changed) break;
  }
  if (!isBg.some(Boolean)) isBg = cand.some(Boolean) ? cand : C.map(() => true);
  // Valeur de fond par tuile : la sienne, sinon médiane des tuiles de fond voisines (rayon croissant).
  const V: Array<[number, number, number]> = C.map((c, k) => {
    if (isBg[k]) return c;
    const tx = k % gw, ty = (k - tx) / gw;
    for (let rad = 1; rad <= Math.max(gw, gh); rad++) {
      const r: number[] = [], g: number[] = [], b: number[] = [];
      for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
        const yy = ty + dy, xx = tx + dx;
        if (yy < 0 || xx < 0 || yy >= gh || xx >= gw || !isBg[yy * gw + xx]) continue;
        const c2 = C[yy * gw + xx];
        r.push(c2[0]); g.push(c2[1]); b.push(c2[2]);
      }
      if (r.length >= 3 || (r.length && rad > 3)) return [med(r), med(g), med(b)];
    }
    return c;
  });
  const model = (x: number, y: number): [number, number, number] => {
    const fx = Math.min(gw - 1, Math.max(0, x / tile - 0.5)), fy = Math.min(gh - 1, Math.max(0, y / tile - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1);
    const ax = fx - x0, ay = fy - y0;
    const a = V[y0 * gw + x0], b = V[y0 * gw + x1], c = V[y1 * gw + x0], d = V[y1 * gw + x1];
    return [0, 1, 2].map((k) => (a[k] * (1 - ax) + b[k] * ax) * (1 - ay) + (c[k] * (1 - ax) + d[k] * ax) * ay) as [number, number, number];
  };
  // Affinage : la médiane d'une tuile en partie couverte par la clé est tirée vers le métal. On la
  // recalcule sur les seuls pixels proches du modèle (±15 %), deux fois.
  for (let pass = 0; pass < 2; pass++) {
    const nextV = V.map((v) => v.slice() as [number, number, number]);
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      const r: number[] = [], g: number[] = [], b: number[] = [];
      let total = 0;
      for (let y = ty * tile; y < (ty + 1) * tile; y += 2) for (let x = tx * tile; x < (tx + 1) * tile; x += 2) {
        total++;
        const i = y * w + x;
        const e = model(x, y);
        if (Math.abs((R[i] + G[i] + B[i] + 1) / (e[0] + e[1] + e[2] + 1) - 1) > 0.15) continue;
        r.push(R[i]); g.push(G[i]); b.push(B[i]);
      }
      if (r.length >= total * 0.25) nextV[ty * gw + tx] = [med(r), med(g), med(b)];
    }
    for (let k = 0; k < V.length; k++) V[k] = nextV[k];
  }
  const bgTile = (x: number, y: number) => isBg[Math.min(gh - 1, Math.floor(y / tile)) * gw + Math.min(gw - 1, Math.floor(x / tile))];
  return { model, bgTile, tile, gw, gh, isBg };
}

/** Morphologie carrée (rayon r), séparable : dilatation (max) ou érosion (min). */
export function morph(src: Uint8Array, w: number, h: number, r: number, dilate: boolean): Uint8Array {
  // Élément carré séparable, fenêtre glissante (compte des 1) : O(n) quel que soit r.
  // Hors image : 0 en dilatation, 1 en érosion.
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const win = 2 * r + 1;
  const oob = dilate ? 0 : 1;
  // Lignes.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let cnt = 0;
    for (let k = -r; k <= r; k++) cnt += k < 0 || k >= w ? oob : src[row + k] ? 1 : 0;
    for (let x = 0; x < w; x++) {
      tmp[row + x] = dilate ? (cnt > 0 ? 1 : 0) : cnt === win ? 1 : 0;
      const o = x - r, i = x + r + 1;
      cnt -= o < 0 ? oob : src[row + o] ? 1 : 0;
      cnt += i >= w ? oob : src[row + i] ? 1 : 0;
    }
  }
  // Colonnes (compteurs par colonne, parcours ligne par ligne : accès mémoire contigus).
  const cnt = new Int32Array(w);
  for (let k = -r; k <= r; k++) {
    if (k < 0 || k >= h) { if (oob) for (let x = 0; x < w; x++) cnt[x]++; }
    else { const row = k * w; for (let x = 0; x < w; x++) cnt[x] += tmp[row + x]; }
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    if (dilate) for (let x = 0; x < w; x++) out[row + x] = cnt[x] > 0 ? 1 : 0;
    else for (let x = 0; x < w; x++) out[row + x] = cnt[x] === win ? 1 : 0;
    const o = y - r, i = y + r + 1;
    if (o < 0) { if (oob) for (let x = 0; x < w; x++) cnt[x]--; }
    else { const ro = o * w; for (let x = 0; x < w; x++) cnt[x] -= tmp[ro + x]; }
    if (i >= h) { if (oob) for (let x = 0; x < w; x++) cnt[x]++; }
    else { const ri = i * w; for (let x = 0; x < w; x++) cnt[x] += tmp[ri + x]; }
  }
  return out;
}

/**
 * Remplit les trous du masque (zones de fond qui ne touchent pas le bord de l'image) : métal lisse
 * ou reflet entouré de métal texturé. Exception : l'ombre portée coincée entre la clé et le liseré de
 * son bord flou. Un trou n'est laissé vide que s'il est surtout « ombre » (plus sombre que le fond,
 * même teinte, lisse) ET qu'il longe le fond extérieur (bande mince le long du contour), alors qu'une
 * zone lisse du métal est entourée de clé.
 */
function fillHoles(mask: Uint8Array, w: number, h: number, shadowLike: Uint8Array, r: number): void {
  const n = w * h;
  // Fond extérieur (relié au bord de l'image), puis sa dilatation : le voisinage du contour.
  const outside = new Uint8Array(n);
  const q0: number[] = [];
  const seed = (i: number) => { if (!mask[i] && !outside[i]) { outside[i] = 1; q0.push(i); } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  for (let k = 0; k < q0.length; k++) {
    const i = q0[k], x = i % w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < n - w) seed(i + w);
  }
  const nearOut = morph(outside, w, h, 2 * r + 4, true);
  const zone = new Uint8Array(n);
  for (let s0 = 0; s0 < n; s0++) {
    if (mask[s0] || outside[s0] || zone[s0]) continue;
    const q = [s0];
    zone[s0] = 1;
    let shadow = 0, near = 0;
    for (let k = 0; k < q.length; k++) {
      const i = q[k], x = i % w;
      shadow += shadowLike[i];
      near += nearOut[i];
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]) {
        if (j >= 0 && !mask[j] && !zone[j]) { zone[j] = 1; q.push(j); }
      }
    }
    const castShadow = shadow >= 0.6 * q.length && near >= 0.6 * q.length && q.length >= Math.max(60, n * 0.0015);
    if (!castShadow) for (const i of q) mask[i] = 1;
  }
}

export function eraseBackground(
  channels: [Uint8Array, Uint8Array, Uint8Array],
  grayWork: Gray,
  opts: EraserOptions = {},
): EraserResult {
  const [R, G, B] = channels;
  const { width: w, height: h } = grayWork;
  const n = w * h;
  const gray = medianBlur5(grayWork);
  const edges = canny(gray, 40, 100, sobel(gray));
  const { model: bg, tile, gw, gh, isBg } = localBackgroundModel(R, G, B, w, h);
  const chromaT = opts.chroma ?? 0.065;

  // Écart-type local (rayon 2) du gris, par images intégrales.
  const I1 = new Float64Array((w + 1) * (h + 1)), I2 = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let a = 0, b = 0;
    for (let x = 0; x < w; x++) {
      const v = gray.data[y * w + x];
      a += v; b += v * v;
      I1[(y + 1) * (w + 1) + x + 1] = I1[y * (w + 1) + x + 1] + a;
      I2[(y + 1) * (w + 1) + x + 1] = I2[y * (w + 1) + x + 1] + b;
    }
  }
  const sd = (x: number, y: number) => {
    const x0 = Math.max(0, x - 2), x1 = Math.min(w, x + 3), y0 = Math.max(0, y - 2), y1 = Math.min(h, y + 3);
    const k = (x1 - x0) * (y1 - y0);
    const s1 = I1[y1 * (w + 1) + x1] - I1[y0 * (w + 1) + x1] - I1[y1 * (w + 1) + x0] + I1[y0 * (w + 1) + x0];
    const s2 = I2[y1 * (w + 1) + x1] - I2[y0 * (w + 1) + x1] - I2[y1 * (w + 1) + x0] + I2[y0 * (w + 1) + x0];
    const m = s1 / k;
    return Math.sqrt(Math.max(0, s2 / k - m * m));
  };

  // Seuils LOCAUX adaptés au fond (par tuile de fond) : un fond granuleux ou brillant (similicuir noir,
  // reflet) varie beaucoup plus qu'un papier blanc, et son grain est plus marqué dans les zones éclairées.
  // Par tuile : 90e centile de l'écart au modèle et de la texture des pixels de fond (métal exclu).
  const q = (v: number[], p: number) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor((v.length - 1) * p)] : NaN);
  const devT = new Float64Array(gw * gh).fill(NaN), texT = new Float64Array(gw * gh).fill(NaN);
  for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
    const k = ty * gw + tx;
    // Tuiles de fond entourées de fond seulement : celles qui touchent la clé contiennent du métal.
    let inner = isBg[k];
    for (let dy = -1; dy <= 1 && inner; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = ty + dy, xx = tx + dx;
      if (yy >= 0 && xx >= 0 && yy < gh && xx < gw && !isBg[yy * gw + xx]) { inner = false; break; }
    }
    if (!inner) continue;
    const dv: number[] = [], tv: number[] = [];
    for (let y = ty * tile; y < (ty + 1) * tile; y += 2) for (let x = tx * tile; x < (tx + 1) * tile; x += 2) {
      const i = y * w + x;
      const e = bg(x, y);
      const le = e[0] + e[1] + e[2] + 1, lp = R[i] + G[i] + B[i] + 1;
      const d = Math.abs(lp / le - 1);
      const dc = Math.abs(R[i] / lp - e[0] / le) + Math.abs(G[i] / lp - e[1] / le) + Math.abs(B[i] / lp - e[2] / le);
      if (d > 0.5 || dc > 0.04) continue;
      dv.push(d);
      tv.push(sd(x, y));
    }
    if (dv.length >= 8) { devT[k] = q(dv, 0.9); texT[k] = q(tv, 0.9); }
  }
  // Tuiles sans mesure (clé, objets) : médiane des tuiles mesurées voisines, sinon globale.
  const fill = (arr: Float64Array) => {
    const all = Array.from(arr).filter(Number.isFinite);
    const glob = all.length ? q(all, 0.5) : 0;
    const out = Float64Array.from(arr);
    for (let k = 0; k < arr.length; k++) {
      if (Number.isFinite(arr[k])) continue;
      const tx = k % gw, ty = (k - tx) / gw;
      let v = NaN;
      for (let rad = 1; rad <= 4 && !Number.isFinite(v); rad++) {
        const near: number[] = [];
        for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
          const yy = ty + dy, xx = tx + dx;
          if (yy >= 0 && xx >= 0 && yy < gh && xx < gw && Number.isFinite(arr[yy * gw + xx])) near.push(arr[yy * gw + xx]);
        }
        if (near.length) v = q(near, 0.5);
      }
      out[k] = Number.isFinite(v) ? v : glob;
    }
    return out;
  };
  const devL = fill(devT), texL = fill(texT);
  const at = (arr: Float64Array, x: number, y: number) => {
    const fx = Math.min(gw - 1, Math.max(0, x / tile - 0.5)), fy = Math.min(gh - 1, Math.max(0, y / tile - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1);
    const ax = fx - x0, ay = fy - y0;
    return (arr[y0 * gw + x0] * (1 - ax) + arr[y0 * gw + x1] * ax) * (1 - ay) + (arr[y1 * gw + x0] * (1 - ax) + arr[y1 * gw + x1] * ax) * ay;
  };

  let mask: Uint8Array = new Uint8Array(n);
  const shadowLike = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const e = bg(x, y);
      const le = e[0] + e[1] + e[2] || 1;
      const lp = R[i] + G[i] + B[i] || 1;
      const ratio = lp / le;
      const dc = Math.abs(R[i] / lp - e[0] / le) + Math.abs(G[i] / lp - e[1] / le) + Math.abs(B[i] / lp - e[2] / le);
      // L'ombre prend un léger reflet chaud du métal (écart de teinte ≈ 0,045 mesuré) : une teinte
      // modérément différente ne suffit donc pas, il faut aussi la texture du métal.
      // Seuils locaux (× 2 le grain du fond voisin) ; options = valeurs imposées.
      const dHi = at(devL, x, y);
      const brighterT = opts.brighter ?? Math.max(1.1, 1 + 2 * dHi);
      const darkerT = Math.max(0.05, Math.min(0.25, 1 - 2 * dHi));
      const textureT = opts.texture ?? Math.max(6, 2 * at(texL, x, y));
      let fg = false;
      if (ratio > brighterT || ratio < darkerT) fg = true;
      else if (dc > chromaT) fg = true;
      else if (ratio < 0.93 || dc > chromaT / 2) fg = sd(x, y) > textureT;
      mask[i] = fg ? 1 : 0;
      if (!fg && ratio >= darkerT && ratio < 0.95 && dc <= chromaT) shadowLike[i] = 1;
    }
  }
  // Nettoyage : fermeture (relie le métal autour des zones lisses), trous remplis, ouverture.
  const r = Math.max(2, Math.round(Math.min(w, h) * 0.004));
  mask = morph(morph(mask, w, h, r, true), w, h, r, false);
  fillHoles(mask, w, h, shadowLike, r);
  // Ouverture : retire les liserés fins (bord flou de l'ombre) et les poussières.
  mask = morph(morph(mask, w, h, 2, false), w, h, 2, true);
  const c = bg(w / 2, h / 2);
  return { mask, gray, edges, bgAt: bg, background: [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])] };
}

export { resizeArea };
