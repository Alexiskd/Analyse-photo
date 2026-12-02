/**
 * Détourage local de la clé, sans API : le fond est tout ce qu'on peut atteindre depuis les bords de la photo sans
 * franchir un contour net. Les ombres douces n'ont pas de contour net et partent avec le fond ; les reflets clairs
 * à l'intérieur de la clé sont enfermés par son contour et restent avec elle. Fonction pure.
 */
import { boucherTrous, canal, centile, dilater, eroder, flou, gradient, plusGrandeComposante, remplirDepuisBords, type ImageRGBA, type Masque } from './image';

export interface OptionsDetourage {
  /** Facteur du seuil de contour (1 = automatique). */
  sensibilite?: number;
}

/** Pixels de l'anneau de bord de l'image (2 % du petit côté), pour estimer le fond. */
function anneau(w: number, h: number): number[] {
  const e = Math.max(2, Math.round(0.02 * Math.min(w, h)));
  const out: number[] = [];
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 2) if (x < e || y < e || x >= w - e || y >= h - e) out.push(y * w + x);
  return out;
}

/**
 * Cale le bord du masque sur la crête du contour : un pixel du bord encore dans la bande de contour est retiré tant
 * qu'un voisin plus à l'intérieur a un contour plus fort (le vrai bord de la clé est plus loin). Les halos d'ombre
 * autour de la clé disparaissent sans rogner les arêtes nettes.
 */
function caler(masque: Uint8Array, contour: Float32Array, seuil: number, w: number, h: number, passes: number): Uint8Array {
  const m = masque.slice();
  for (let p = 0; p < passes; p++) {
    const retires: number[] = [];
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!m[i]) continue;
        const voisins = [i - 1, i + 1, i - w, i + w];
        if (voisins.every((v) => m[v])) continue;
        if (contour[i] <= seuil || voisins.some((v) => m[v] && contour[v] > contour[i])) retires.push(i);
      }
    if (!retires.length) break;
    for (const i of retires) m[i] = 0;
  }
  return m;
}

export function detourer(img: ImageRGBA, o: OptionsDetourage = {}): Masque {
  const w = img.largeur;
  const h = img.hauteur;
  const r = flou(canal(img, 0), w, h);
  const g = flou(canal(img, 1), w, h);
  const b = flou(canal(img, 2), w, h);

  // Contours : le plus fort des trois canaux (un fond bleu et une clé grise de même clarté restent séparés).
  const contour = gradient(r, w, h);
  gradient(g, w, h, contour);
  gradient(b, w, h, contour);

  // Fond : couleur médiane de l'anneau de bord, et grain du papier (bruit du gradient sur ce même anneau).
  const bord = anneau(w, h);
  const fondR = centile(bord.map((i) => r[i]), 0.5);
  const fondG = centile(bord.map((i) => g[i]), 0.5);
  const fondB = centile(bord.map((i) => b[i]), 0.5);
  const grain = centile(bord.map((i) => contour[i]), 0.9);
  const seuil = Math.min(26, Math.max(5, 2.5 * grain + 3)) * (o.sensibilite ?? 1);

  // Barrière : contours épaissis d'un rayon qui suit la taille de la photo, pour fermer les petites brèches.
  const rayon = Math.max(1, Math.round(Math.max(w, h) / 500));
  const net = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) net[i] = contour[i] > seuil ? 1 : 0;
  const barriere = dilater(net, w, h, rayon);

  // Le fond passe par les pixels sans contour dont la teinte reste celle du fond (plus sombre toléré : les ombres).
  const fondLum = (fondR + fondG + fondB) / 3;
  const libre = (i: number): boolean => {
    if (barriere[i]) return false;
    const lum = (r[i] + g[i] + b[i]) / 3;
    const dr = r[i] - lum - (fondR - fondLum);
    const dg = g[i] - lum - (fondG - fondLum);
    const db = b[i] - lum - (fondB - fondLum);
    return Math.abs(dr) + Math.abs(dg) + Math.abs(db) < 60 && lum > fondLum - 130 && lum < fondLum + 70;
  };
  const fond = remplirDepuisBords(libre, w, h);

  let cle: Uint8Array = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) cle[i] = fond[i] ? 0 : 1;
  cle = boucherTrous(plusGrandeComposante(cle, w, h), w, h);
  // La barrière a grossi la clé : son bord est ramené sur la crête du contour, puis les fils d'un pixel sont enlevés.
  cle = caler(cle, contour, seuil, w, h, 3 * rayon + 3);
  cle = dilater(eroder(cle, w, h, 1), w, h, 1);
  cle = plusGrandeComposante(cle, w, h);
  return { largeur: w, hauteur: h, data: cle };
}

/** Part de l'image couverte par le masque (0 à 1). */
export function couverture(m: Masque): number {
  let n = 0;
  for (let i = 0; i < m.data.length; i++) n += m.data[i];
  return n / m.data.length;
}
