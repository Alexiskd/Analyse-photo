/**
 * Scan fictif tiré d'un gabarit du catalogue (ébauche mesurée en taille réelle) : photo de synthèse d'une clé taillée
 * dont TOUT est connu (cran de butée, pointe, nombre, position et profondeur des creux, échelle). Le modèle la traite
 * comme un vrai scan ; l'écart entre ce qu'il trouve et la vérité devient une réponse au formulaire, qui sert au
 * réentraînement des perceptrons.
 *
 * Repère de la clé en mm : X du cran de butée (0) vers la pointe (longueurMm), Y du dos (0) vers les dents. Tête de
 * −teteMm à 0, du dessous du dos jusqu'au cran ; lame selon le profil haut / bas du gabarit, entaillée de creux en V
 * (90°, fond plat de 0,2 mm). Photo : rotation, échelle, fond dégradé, ombre douce, bruit et grain du métal tirés au
 * hasard (graine fixe : le même scan se refait à l'identique). Sur-échantillonnage 2 × 2 (bords anticrénelés).
 */
import type { Point } from '../analysis.types';
import { N_ECH, type Gabarit } from './gabarit';

export interface VeriteScan {
  reference: string;
  pxParMm: number;
  angleDeg: number;
  /** Cran de butée (haut de lame) et pointe, en px de la photo. */
  butee: Point;
  pointe: Point;
  /** Creux dans l'ordre butée → pointe : position (mm depuis la butée) et profondeur réelle (fond → dos, mm). */
  creux: Array<{ xMm: number; profondeurMm: number }>;
  /** Passage photo → repère de la clé (mm). */
  versCle: (p: Point) => Point;
}

export interface ScanFictif {
  rgb: Uint8Array;
  width: number;
  height: number;
  verite: VeriteScan;
}

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
export function hasard(graine: number) {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function scanFictif(g: Gabarit, graine: number, o: { largeurPx?: number; hauteurPx?: number } = {}): ScanFictif {
  const rnd = hasard(graine);
  const entre = (a: number, b: number) => a + (b - a) * rnd();
  const W = o.largeurPx ?? 1600, H = o.hauteurPx ?? 1200;
  const L = g.longueurMm, Lt = g.longueurMm + g.teteMm;
  // Échelle : la clé occupe 55 à 80 % de la largeur de la photo.
  const pxParMm = (W * entre(0.55, 0.8)) / Lt;
  const angleDeg = entre(-35, 35) + (rnd() < 0.5 ? 0 : 180);
  const a = (angleDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const hautTete = g.largeurMm + Math.max(g.cranMm, 0.5);
  const basTete = -Math.max(0.6, 0.25 * hautTete);
  // Centre de la clé au centre de la photo (± 5 %).
  const cx = W / 2 + entre(-0.05, 0.05) * W, cy = H / 2 + entre(-0.05, 0.05) * H;
  const mx = (L - g.teteMm) / 2, my = (hautTete + basTete) / 2;
  const versImg = (x: number, y: number): Point => {
    const X = (x - mx) * pxParMm, Y = -(y - my) * pxParMm;
    return [cx + X * c - Y * s, cy + X * s + Y * c];
  };
  const versCle = (p: Point): Point => {
    const X = p[0] - cx, Y = p[1] - cy;
    return [(X * c + Y * s) / pxParMm + mx, -(-X * s + Y * c) / pxParMm + my];
  };

  // Profil du gabarit interpolé (mm au-dessus du dos).
  const prof = (v: number[], x: number) => {
    const t = Math.min(N_ECH - 1, Math.max(0, (x / L) * N_ECH - 0.5));
    const i = Math.floor(t), f = t - i;
    return v[i] * (1 - f) + v[Math.min(N_ECH - 1, i + 1)] * f;
  };
  // Creux : 4 à 6, au pas régulier de 15 % à 85 % de la lame, profondeur d'entaille 10 à 45 % de la largeur.
  const n = 4 + Math.floor(rnd() * 3);
  const creux: VeriteScan['creux'] = [];
  const entailles: Array<{ x: number; d: number }> = [];
  for (let k = 0; k < n; k++) {
    const x = L * (0.15 + (0.7 * k) / (n - 1)) + entre(-0.03, 0.03) * L;
    const d = g.largeurMm * entre(0.1, 0.45);
    entailles.push({ x, d });
    creux.push({ xMm: Math.round(x * 1000) / 1000, profondeurMm: Math.round((prof(g.haut, x) - d) * 1000) / 1000 });
  }
  const demiPas = (0.7 * L) / (n - 1) / 2;
  const entaille = (x: number) => {
    let e = 0;
    for (const t of entailles) {
      // V à 90° (pente 1) à fond plat de 0,2 mm, limité au demi-pas : deux creux ne se mangent pas.
      const dx = Math.abs(x - t.x);
      if (dx < demiPas) e = Math.max(e, t.d - Math.max(0, dx - 0.1));
    }
    return e;
  };
  const dans = (x: number, y: number) => {
    if (x >= -g.teteMm && x < 0) {
      // Tête aux coins arrondis (rayon 15 % de sa hauteur).
      const r = 0.15 * (hautTete - basTete);
      const qx = Math.max(-g.teteMm + r - x, 0), qy = Math.max(basTete + r - y, y - (hautTete - r), 0);
      return y >= basTete && y <= hautTete && Math.hypot(qx, qy) <= r;
    }
    if (x < 0 || x > L) return false;
    return y >= prof(g.bas, x) && y <= prof(g.haut, x) - entaille(x);
  };

  // Rendu : fond dégradé, ombre portée douce, métal grainé, bruit du capteur.
  const fond0 = entre(185, 225), pente = entre(-0.02, 0.02);
  const metal = entre(75, 100), teinte = [entre(0.95, 1.05), 1, entre(0.92, 1.02)];
  const ombre: Point = [entre(0.3, 1.2), entre(-1.2, -0.3)];
  const rgb = new Uint8Array(W * H * 3);
  const sous = [0.25, 0.75];
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      let cov = 0, covOmbre = 0;
      for (const sy of sous)
        for (const sx of sous) {
          const [x, y] = versCle([px + sx, py + sy]);
          if (dans(x, y)) cov++;
          else if (dans(x - ombre[0], y - ombre[1])) covOmbre++;
        }
      cov /= 4;
      covOmbre /= 4;
      const bruit = (rnd() - 0.5) * 6;
      const fond = fond0 + pente * (px + py) - 35 * covOmbre;
      const [kx] = cov > 0 ? versCle([px, py]) : [0];
      const cle = metal + 12 * Math.sin(kx * 3.1) + 4 * Math.sin(kx * 17);
      const v = fond * (1 - cov) + cle * cov + bruit;
      const i = (py * W + px) * 3;
      for (let ch = 0; ch < 3; ch++) rgb[i + ch] = Math.max(0, Math.min(255, Math.round(v * teinte[ch])));
    }
  }
  const verite: VeriteScan = {
    reference: g.reference,
    pxParMm: Math.round(pxParMm * 1000) / 1000,
    angleDeg: Math.round(angleDeg * 10) / 10,
    butee: versImg(0, prof(g.haut, 0)),
    pointe: versImg(L, (prof(g.haut, L) + prof(g.bas, L)) / 2),
    creux,
    versCle,
  };
  return { rgb, width: W, height: H, verite };
}

/** Réponses au formulaire déduites de la vérité : butée, pointe (tolérance 0,3 mm le long de la lame), creux. */
export function reponsesFictives(v: VeriteScan, trouve: { butee: Point; pointe: Point } | null, creuxDetectes: number | null) {
  const ecart = (p: Point, xVrai: number) => v.versCle(p)[0] - xVrai;
  const r: Record<string, unknown> = {
    cleTypeReel: 'taillee',
    creuxReel: v.creux.length,
    creuxDetectes,
    doubleProfil: 'non',
    profondeursReelles: v.creux.map((c) => c.profondeurMm),
    reperage: trouve ? 'ok' : 'rogne',
    fictif: true,
  };
  if (trouve) {
    const db = ecart(trouve.butee, 0), dp = ecart(trouve.pointe, v.versCle(v.pointe)[0]);
    r.butee = Math.abs(db) <= 0.3 ? 'ok' : db < 0 ? 'trop-tete' : 'trop-pointe';
    r.pointe = Math.abs(dp) <= 0.3 ? 'ok' : dp < 0 ? 'courte' : 'longue';
    r.ecartsMm = { butee: Math.round(db * 1000) / 1000, pointe: Math.round(dp * 1000) / 1000 };
  }
  if (typeof creuxDetectes === 'number') r.reperes = creuxDetectes === v.creux.length ? 'ok' : creuxDetectes < v.creux.length ? 'manquants' : 'trop';
  return r;
}
