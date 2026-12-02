/**
 * Briques de traitement d'image sur tableaux typés, sans dépendance : elles tournent telles quelles dans le
 * Web Worker du navigateur et dans les tests. Fonctions pures.
 */

export interface ImageRGBA {
  largeur: number;
  hauteur: number;
  data: Uint8ClampedArray;
}

/** Masque binaire (1 = clé). */
export interface Masque {
  largeur: number;
  hauteur: number;
  data: Uint8Array;
}

/** Canal d'une image en flottants (0 = rouge, 1 = vert, 2 = bleu). */
export function canal(img: ImageRGBA, c: 0 | 1 | 2): Float32Array {
  const n = img.largeur * img.hauteur;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = img.data[i * 4 + c];
  return out;
}

/** Flou boîte 3 × 3 séparable, répété `passes` fois (deux passes ≈ flou gaussien léger). */
export function flou(src: Float32Array, w: number, h: number, passes = 2): Float32Array {
  let a = src;
  const tmp = new Float32Array(w * h);
  for (let p = 0; p < passes; p++) {
    const b = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) tmp[o + x] = (a[o + Math.max(0, x - 1)] + a[o + x] + a[o + Math.min(w - 1, x + 1)]) / 3;
    }
    for (let y = 0; y < h; y++) {
      const o = y * w;
      const haut = Math.max(0, y - 1) * w;
      const bas = Math.min(h - 1, y + 1) * w;
      for (let x = 0; x < w; x++) b[o + x] = (tmp[haut + x] + tmp[o + x] + tmp[bas + x]) / 3;
    }
    a = b;
  }
  return a;
}

/** Norme du gradient de Sobel ; `dans` reçoit le maximum avec ce qu'il contient déjà (cumul de plusieurs canaux). */
export function gradient(c: Float32Array, w: number, h: number, dans?: Float32Array): Float32Array {
  const out = dans ?? new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = c[i - w + 1] + 2 * c[i + 1] + c[i + w + 1] - c[i - w - 1] - 2 * c[i - 1] - c[i + w - 1];
      const gy = c[i + w - 1] + 2 * c[i + w] + c[i + w + 1] - c[i - w - 1] - 2 * c[i - w] - c[i - w + 1];
      const g = Math.sqrt(gx * gx + gy * gy) / 4;
      if (g > out[i]) out[i] = g;
    }
  }
  return out;
}

/** Dilatation (valeur 1) ou érosion (valeur 0) d'un masque par un carré de rayon r, séparable. */
function morpho(m: Uint8Array, w: number, h: number, r: number, valeur: 0 | 1): Uint8Array {
  if (r <= 0) return m.slice();
  const tmp = new Uint8Array(w * h).fill(1 - valeur);
  const out = new Uint8Array(w * h).fill(1 - valeur);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      for (let k = x0; k <= x1; k++)
        if (m[y * w + k] === valeur) {
          tmp[y * w + x] = valeur;
          break;
        }
    }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++)
      for (let k = y0; k <= y1; k++)
        if (tmp[k * w + x] === valeur) {
          out[y * w + x] = valeur;
          break;
        }
  }
  return out;
}

export const dilater = (m: Uint8Array, w: number, h: number, r: number): Uint8Array => morpho(m, w, h, r, 1);
export const eroder = (m: Uint8Array, w: number, h: number, r: number): Uint8Array => morpho(m, w, h, r, 0);

/**
 * Remplissage depuis les bords de l'image : renvoie les pixels atteints (1) en passant par les pixels `libre`
 * voisins par un côté.
 */
export function remplirDepuisBords(libre: (i: number) => boolean, w: number, h: number): Uint8Array {
  const atteint = new Uint8Array(w * h);
  const file = new Int32Array(w * h);
  let fin = 0;
  const pousser = (i: number) => {
    if (!atteint[i] && libre(i)) {
      atteint[i] = 1;
      file[fin++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    pousser(x);
    pousser((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    pousser(y * w);
    pousser(y * w + w - 1);
  }
  for (let debut = 0; debut < fin; debut++) {
    const i = file[debut];
    const x = i % w;
    if (x > 0) pousser(i - 1);
    if (x < w - 1) pousser(i + 1);
    if (i >= w) pousser(i - w);
    if (i < (h - 1) * w) pousser(i + w);
  }
  return atteint;
}

/** Garde la plus grande composante connexe du masque (voisinage par les côtés). */
export function plusGrandeComposante(m: Uint8Array, w: number, h: number): Uint8Array {
  const etiquette = new Int32Array(w * h);
  const file = new Int32Array(w * h);
  let meilleure = 0;
  let taille = 0;
  let courante = 0;
  for (let depart = 0; depart < w * h; depart++) {
    if (!m[depart] || etiquette[depart]) continue;
    courante++;
    let fin = 0;
    etiquette[depart] = courante;
    file[fin++] = depart;
    for (let debut = 0; debut < fin; debut++) {
      const i = file[debut];
      const x = i % w;
      const voisins = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const v of voisins)
        if (v >= 0 && v < w * h && m[v] && !etiquette[v]) {
          etiquette[v] = courante;
          file[fin++] = v;
        }
    }
    if (fin > taille) {
      taille = fin;
      meilleure = courante;
    }
  }
  const out = new Uint8Array(w * h);
  if (meilleure) for (let i = 0; i < w * h; i++) out[i] = etiquette[i] === meilleure ? 1 : 0;
  return out;
}

/** Bouche les trous du masque (tout ce que le fond ne peut pas atteindre depuis les bords). */
export function boucherTrous(m: Uint8Array, w: number, h: number): Uint8Array {
  const fond = remplirDepuisBords((i) => !m[i], w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = fond[i] ? 0 : 1;
  return out;
}

/** Valeur au rang p (0 à 1) d'une liste de nombres. */
export function centile(valeurs: ArrayLike<number>, p: number): number {
  const tri = Array.from(valeurs).filter(Number.isFinite).sort((a, b) => a - b);
  if (!tri.length) return NaN;
  return tri[Math.min(tri.length - 1, Math.max(0, Math.round((tri.length - 1) * p)))];
}

/** Réduit une image par moyenne de blocs pour que son grand côté ne dépasse pas `cote` (jamais d'agrandissement). */
export function reduire(img: ImageRGBA, cote: number): ImageRGBA {
  const f = Math.max(img.largeur, img.hauteur) / cote;
  if (f <= 1) return img;
  const w = Math.max(1, Math.round(img.largeur / f));
  const h = Math.max(1, Math.round(img.hauteur / f));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * img.hauteur) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.hauteur) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * img.largeur) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.largeur) / w));
      let r = 0, g = 0, b = 0, a = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * img.largeur + xx) * 4;
          r += img.data[i];
          g += img.data[i + 1];
          b += img.data[i + 2];
          a += img.data[i + 3];
        }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * w + x) * 4;
      data[o] = r / n;
      data[o + 1] = g / n;
      data[o + 2] = b / n;
      data[o + 3] = a / n;
    }
  }
  return { largeur: w, hauteur: h, data };
}
