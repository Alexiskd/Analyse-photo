/**
 * Orientation automatique : la clé est redressée tête à gauche, pointe à droite, dents en haut, le dos de la lame
 * (« Côté bas lame ») à l'horizontale. Fonctions pures.
 */
import { centile, type ImageRGBA, type Masque } from './image';
import type { ProfilCle } from '../types';

/** Matrice 2 × 2 [a, b, c, d] : (x, y) → (a·x + b·y, c·x + d·y). */
export type Matrice = [number, number, number, number];

const produit = (m: Matrice, n: Matrice): Matrice => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3]];
const rotation = (a: number): Matrice => [Math.cos(a), -Math.sin(a), Math.sin(a), Math.cos(a)];
const inverse = (m: Matrice): Matrice => {
  const det = m[0] * m[3] - m[1] * m[2];
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
};

/** Centre et angle du grand axe du masque (analyse en composantes principales). */
export function axePrincipal(m: Masque): { cx: number; cy: number; angle: number } {
  let n = 0, sx = 0, sy = 0;
  for (let y = 0; y < m.hauteur; y++)
    for (let x = 0; x < m.largeur; x++)
      if (m.data[y * m.largeur + x]) {
        n++;
        sx += x;
        sy += y;
      }
  if (!n) return { cx: m.largeur / 2, cy: m.hauteur / 2, angle: 0 };
  const cx = sx / n;
  const cy = sy / n;
  let xx = 0, yy = 0, xy = 0;
  for (let y = 0; y < m.hauteur; y++)
    for (let x = 0; x < m.largeur; x++)
      if (m.data[y * m.largeur + x]) {
        xx += (x - cx) * (x - cx);
        yy += (y - cy) * (y - cy);
        xy += (x - cx) * (y - cy);
      }
  return { cx, cy, angle: 0.5 * Math.atan2(2 * xy, xx - yy) };
}

/** Transformation de la photo vers l'image redressée. */
export interface Redressement {
  /** Rotation appliquée à la photo (degrés, sens horaire à l'écran). */
  angleDeg: number;
  /** La clé a été retournée (image miroir) pour mettre les dents en haut. */
  miroir: boolean;
}

/**
 * Rééchantillonne la photo et son masque : un point `p` de la sortie vient du point `centre + M·(p − origine)` de la
 * photo. La sortie est cadrée sur la clé avec une marge ; le fond détouré devient blanc.
 */
export function transformer(img: ImageRGBA, masque: Masque, m: Matrice, cx: number, cy: number, margeRel = 0.06): { image: ImageRGBA; masque: Masque } {
  const inv = inverse(m);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let y = 0; y < masque.hauteur; y++)
    for (let x = 0; x < masque.largeur; x++)
      if (masque.data[y * masque.largeur + x]) {
        const u = inv[0] * (x - cx) + inv[1] * (y - cy);
        const v = inv[2] * (x - cx) + inv[3] * (y - cy);
        if (u < x0) x0 = u;
        if (u > x1) x1 = u;
        if (v < y0) y0 = v;
        if (v > y1) y1 = v;
      }
  if (!Number.isFinite(x0)) return { image: img, masque };
  const marge = Math.round(margeRel * Math.max(x1 - x0, y1 - y0)) + 2;
  const w = Math.ceil(x1 - x0) + 2 * marge;
  const h = Math.ceil(y1 - y0) + 2 * marge;
  const data = new Uint8ClampedArray(w * h * 4);
  const bin = new Uint8Array(w * h);
  const W = img.largeur;
  const H = img.hauteur;
  for (let v = 0; v < h; v++)
    for (let u = 0; u < w; u++) {
      const du = u - marge + x0;
      const dv = v - marge + y0;
      const sx = cx + m[0] * du + m[1] * dv;
      const sy = cy + m[2] * du + m[3] * dv;
      const o = (v * w + u) * 4;
      data[o] = data[o + 1] = data[o + 2] = data[o + 3] = 255;
      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      if (ix < 0 || iy < 0 || ix >= W - 1 || iy >= H - 1) continue;
      const fx = sx - ix;
      const fy = sy - iy;
      const i00 = iy * W + ix;
      const p = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
      const idx = [i00, i00 + 1, i00 + W, i00 + W + 1];
      // Part de clé sous le pixel : sert de masque (≥ 0,5) et d'adoucissement du bord.
      const part = p[0] * masque.data[idx[0]] + p[1] * masque.data[idx[1]] + p[2] * masque.data[idx[2]] + p[3] * masque.data[idx[3]];
      if (part <= 0) continue;
      bin[v * w + u] = part >= 0.5 ? 1 : 0;
      for (let c = 0; c < 3; c++) {
        const couleur = p[0] * img.data[idx[0] * 4 + c] + p[1] * img.data[idx[1] * 4 + c] + p[2] * img.data[idx[2] * 4 + c] + p[3] * img.data[idx[3] * 4 + c];
        data[o + c] = 255 + (couleur - 255) * part;
      }
    }
  return { image: { largeur: w, hauteur: h, data }, masque: { largeur: w, hauteur: h, data: bin } };
}

/** Bords haut et bas de la clé, colonne par colonne (NaN hors de la clé). */
export function profilDuMasque(m: Masque): ProfilCle {
  const haut = new Array<number>(m.largeur).fill(NaN);
  const bas = new Array<number>(m.largeur).fill(NaN);
  for (let x = 0; x < m.largeur; x++) {
    for (let y = 0; y < m.hauteur; y++)
      if (m.data[y * m.largeur + x]) {
        haut[x] = y;
        break;
      }
    for (let y = m.hauteur - 1; y >= 0; y--)
      if (m.data[y * m.largeur + x]) {
        bas[x] = y;
        break;
      }
  }
  return { haut, bas };
}

/** Profil après un demi-tour (rotation de 180°) ou un retournement haut / bas (miroir). */
export function retournerProfil(p: ProfilCle, hauteur: number, demiTour: boolean): ProfilCle {
  const haut = p.bas.map((v) => hauteur - 1 - v);
  const bas = p.haut.map((v) => hauteur - 1 - v);
  return demiTour ? { haut: haut.reverse(), bas: bas.reverse() } : { haut, bas };
}

export function etendue(p: ProfilCle): { debut: number; fin: number } {
  let debut = 0;
  let fin = p.haut.length - 1;
  while (debut < fin && !Number.isFinite(p.haut[debut])) debut++;
  while (fin > debut && !Number.isFinite(p.haut[fin])) fin--;
  return { debut, fin };
}

/** La tête (partie la plus haute de la clé) est-elle à droite ? */
export function teteADroite(p: ProfilCle): boolean {
  const { debut, fin } = etendue(p);
  const n = fin - debut;
  const epaisseur = (a: number, b: number) => {
    let s = 0, k = 0;
    for (let x = Math.round(debut + a * n); x <= Math.round(debut + b * n); x++)
      if (Number.isFinite(p.haut[x])) {
        s += p.bas[x] - p.haut[x];
        k++;
      }
    return k ? s / k : 0;
  };
  return epaisseur(0.65, 1) > epaisseur(0, 0.35);
}

/** Portion de lame sûre : loin de la tête et du biseau de la pointe (colonnes). */
export function intervalleLame(p: ProfilCle): { a: number; b: number } {
  const { debut, fin } = etendue(p);
  const n = fin - debut;
  return { a: Math.round(debut + 0.62 * n), b: Math.round(debut + 0.88 * n) };
}

/**
 * Enveloppe convexe extérieure d'un bord de la clé (points triés par x) : côté des y croissants pour le bord bas
 * (signe +1), des y décroissants pour le bord haut (signe −1).
 */
function enveloppe(pts: Array<[number, number]>, signe: 1 | -1): Array<[number, number]> {
  const env: Array<[number, number]> = [];
  for (const q of pts) {
    while (env.length >= 2) {
      const [x1, y1] = env[env.length - 2];
      const [x2, y2] = env[env.length - 1];
      if (signe * ((x2 - x1) * (q[1] - y1) - (y2 - y1) * (q[0] - x1)) >= 0) env.pop();
      else break;
    }
    env.push(q);
  }
  return env;
}

function bord(v: number[], a: number, b: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let x = a; x <= b; x++) if (Number.isFinite(v[x])) pts.push([x, v[x]]);
  return pts;
}

/** Écart moyen entre un bord et son enveloppe extérieure (px) : nul pour un bord droit, même incliné. */
function creusement(pts: Array<[number, number]>, signe: 1 | -1): number {
  const env = enveloppe(pts, signe);
  let k = 0;
  let somme = 0;
  for (const [x, y] of pts) {
    while (k + 2 < env.length && env[k + 1][0] <= x) k++;
    const [x1, y1] = env[k];
    const [x2, y2] = env[Math.min(env.length - 1, k + 1)];
    const surLigne = x2 === x1 ? y1 : y1 + ((y2 - y1) * (x - x1)) / (x2 - x1);
    somme += Math.max(0, signe * (surLigne - y));
  }
  return pts.length ? somme / pts.length : 0;
}

/**
 * Matière retirée sur chaque bord de la lame, en fraction de la hauteur de lame : écart moyen entre le bord et son
 * enveloppe extérieure. Le bord le plus entamé est celui des dents.
 */
export function entailles(p: ProfilCle): { haut: number; bas: number } {
  const { a, b } = intervalleLame(p);
  const lame = Math.max(1, centile(p.bas.slice(a, b + 1), 0.95) - centile(p.haut.slice(a, b + 1), 0.05));
  return { haut: creusement(bord(p.haut, a, b), -1) / lame, bas: creusement(bord(p.bas, a, b), 1) / lame };
}

/** Saillie du cran de butée de chaque côté, juste avant la lame (fraction de la hauteur de lame). */
export function saillies(p: ProfilCle): { haut: number; bas: number } {
  const { debut, fin } = etendue(p);
  const n = fin - debut;
  const { a, b } = intervalleLame(p);
  const ligneHaut = centile(p.haut.slice(a, b + 1), 0.05);
  const ligneBas = centile(p.bas.slice(a, b + 1), 0.95);
  const lame = Math.max(1, ligneBas - ligneHaut);
  // Zone du cran : entre la tête et la lame.
  const z0 = Math.round(debut + 0.4 * n);
  const z1 = Math.round(debut + 0.6 * n);
  return {
    haut: Math.max(0, ligneHaut - centile(p.haut.slice(z0, z1), 0.25)) / lame,
    bas: Math.max(0, centile(p.bas.slice(z0, z1), 0.75) - ligneBas) / lame,
  };
}

/** Les dents sont-elles en bas ? (bord bas plus entamé ; clé non taillée : côté où le cran dépasse le plus.) */
export function dentsEnBas(p: ProfilCle): boolean {
  const e = entailles(p);
  if (Math.abs(e.haut - e.bas) > 0.012) return e.bas > e.haut;
  const s = saillies(p);
  return s.bas > s.haut + 0.05;
}

/**
 * Pente du dos de la lame : la plus longue arête de l'enveloppe extérieure du bord bas sur la portion de lame.
 * Vaut pour un dos lisse comme pour un bord taillé (l'enveloppe s'appuie alors sur le sommet des dents).
 */
export function penteDuDos(p: ProfilCle): number {
  const { a, b } = intervalleLame(p);
  const pts = bord(p.bas, a, b);
  if (pts.length < 8) return 0;
  const env = enveloppe(pts, 1);
  let pente = 0;
  let portee = 0;
  for (let i = 0; i + 1 < env.length; i++) {
    const dx = env[i + 1][0] - env[i][0];
    if (dx > portee) {
      portee = dx;
      pente = (env[i + 1][1] - env[i][1]) / dx;
    }
  }
  return pente;
}

/**
 * Redresse la clé : grand axe à l'horizontale, tête à gauche, dents en haut, puis dos de la lame calé à l'horizontale.
 */
export function redresser(img: ImageRGBA, masque: Masque): { image: ImageRGBA; masque: Masque; redressement: Redressement } {
  const { cx, cy, angle } = axePrincipal(masque);
  const brut = transformer(img, masque, rotation(angle), cx, cy);
  let profil = profilDuMasque(brut.masque);
  let sx = 1;
  let sy = 1;
  if (teteADroite(profil)) {
    profil = retournerProfil(profil, brut.masque.hauteur, true);
    sx = -1;
    sy = -1;
  }
  if (dentsEnBas(profil)) {
    profil = retournerProfil(profil, brut.masque.hauteur, false);
    sy = -sy;
  }
  const fin = Math.atan(penteDuDos(profil));
  const m = produit(produit(rotation(angle), [sx, 0, 0, sy]), rotation(fin));
  const sortie = transformer(img, masque, m, cx, cy);
  // Angle total vu par l'utilisateur : rotation de la photo, demi-tour compris.
  const angleDeg = ((-(angle + sx * sy * fin) * 180) / Math.PI + (sx < 0 ? 180 : 0) + 360) % 360;
  return { ...sortie, redressement: { angleDeg: Math.round(angleDeg * 10) / 10, miroir: sx * sy < 0 } };
}
