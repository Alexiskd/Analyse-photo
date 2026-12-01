/**
 * Moteur géométrique de creux : sur une portion du profil de la lame, plusieurs formes de creux sont essayées par force
 * brute (toutes les positions, pentes de flanc et largeurs de fond d'une grille), et la plus ressemblante est gardée.
 *
 * Formes (d = distance au centre c, p = pente des flancs, w = largeur du fond, f = hauteur du fond) :
 *  - V         : f + p·d                                   (fraise pointue)
 *  - V-plat    : f + p·max(0, d − w/2)                     (fraise à fond plat, trapèze)
 *  - V-arrondi : f + p·d²/w si d < w/2, sinon f + p·(d − w/4)  (fond arrondi raccordé aux flancs)
 *  - U         : f + r − √(r² − d²) si d < r (r = w/2), puis flancs de pente p (fraise ronde)
 * Toutes plafonnent à la hauteur de la lame non taillée (haut). Pour chaque essai, la hauteur du fond f est la
 * meilleure au sens des moindres carrés (moyenne des écarts sur les points du creux) ; l'erreur est l'écart
 * quadratique moyen modèle / profil sur la fenêtre. Ressemblance = 1 − erreur / (15 % de la profondeur), bornée à 0..1.
 */

export type FormeV = 'V' | 'V-plat' | 'V-arrondi' | 'U';

export interface AjustementV {
  forme: FormeV;
  /** Centre (même unité que xs), hauteur du fond, pente des flancs, largeur du fond. */
  x: number;
  fond: number;
  pente: number;
  largeurFond: number;
  /** Écart quadratique moyen (px) et ressemblance 0 → 1. */
  erreur: number;
  ressemblance: number;
  /** Nombre de fonctions essayées. */
  essais: number;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Forme d'un creux sans sa hauteur de fond (0 au fond), à la distance d du centre. */
export function formeCreux(forme: FormeV, d: number, pente: number, w: number): number {
  switch (forme) {
    case 'V':
      return pente * d;
    case 'V-plat':
      return pente * Math.max(0, d - w / 2);
    case 'V-arrondi':
      return d < w / 2 ? (pente * d * d) / Math.max(1e-6, w) : pente * (d - w / 4);
    case 'U': {
      const r = w / 2;
      return d < r ? r - Math.sqrt(r * r - d * d) : r + pente * (d - r);
    }
  }
}

/**
 * Meilleure forme de creux entre les indices i0 et i1 du profil h (xs croissants), haut = hauteur de la lame non
 * taillée. null si la portion est trop courte ou sans creux.
 */
export function moteurGeometriqueV(xs: number[], h: number[], i0: number, i1: number, haut: number): AjustementV | null {
  const a = Math.max(0, i0), b = Math.min(xs.length - 1, i1);
  if (b - a < 4) return null;
  const px = xs.slice(a, b + 1), ph = h.slice(a, b + 1);
  const hMin = Math.min(...ph);
  const prof = haut - hMin;
  if (!(prof > 0)) return null;
  const span = px[px.length - 1] - px[0];
  // Points du creux (sous 95 % de la remontée) : ils fixent la hauteur du fond ; le plateau des dents ne la tire pas.
  const dansCreux = ph.map((v) => v < haut - 0.05 * prof);
  const essai = (forme: FormeV, c: number, p: number, w: number) => {
    let s = 0, k = 0;
    for (let i = 0; i < px.length; i++) if (dansCreux[i]) (s += ph[i] - formeCreux(forme, Math.abs(px[i] - c), p, w)), k++;
    const f = k ? s / k : hMin;
    let e = 0;
    for (let i = 0; i < px.length; i++) e += (Math.min(haut, f + formeCreux(forme, Math.abs(px[i] - c), p, w)) - ph[i]) ** 2;
    return { f, e: Math.sqrt(e / px.length) };
  };
  // Grille : pentes de 0,25 à 4 (suite géométrique), largeurs de fond de 5 à 60 % de la fenêtre, centres sur les 70 %
  // du milieu tous les 0,25 px, puis affinage à 0,05 px autour du meilleur.
  const pentes = Array.from({ length: 13 }, (_, i) => 0.25 * Math.pow(16, i / 12));
  const largeurs = [0.05, 0.12, 0.2, 0.3, 0.45, 0.6].map((f) => f * span);
  const formes: Array<[FormeV, number[]]> = [['V', [0]], ['V-plat', largeurs], ['V-arrondi', largeurs], ['U', largeurs]];
  const c0 = px[0] + 0.15 * span, c1 = px[0] + 0.85 * span;
  const pas = Math.max(0.25, span / 240);
  let best: Omit<AjustementV, 'ressemblance' | 'essais'> | null = null;
  let essais = 0;
  const garder = (forme: FormeV, c: number, p: number, w: number) => {
    const r = essai(forme, c, p, w);
    essais++;
    if (!best || r.e < best.erreur) best = { forme, x: c, fond: r.f, pente: p, largeurFond: w, erreur: r.e };
  };
  for (const [forme, ws] of formes) for (const w of ws) for (const p of pentes) for (let c = c0; c <= c1; c += pas) garder(forme, c, p, w);
  const b0 = best as Omit<AjustementV, 'ressemblance' | 'essais'> | null;
  if (!b0) return null;
  // Affinage du centre et de la pente autour du meilleur essai.
  for (let dc = -pas; dc <= pas + 1e-9; dc += pas / 5) for (const fp of [0.94, 0.97, 1, 1.03, 1.06]) garder(b0.forme, b0.x + dc, b0.pente * fp, b0.largeurFond);
  const r = best as unknown as Omit<AjustementV, 'ressemblance' | 'essais'>;
  return {
    forme: r.forme,
    x: r3(r.x),
    fond: r3(r.fond),
    pente: r3(r.pente),
    largeurFond: r3(r.largeurFond),
    erreur: r3(r.erreur),
    ressemblance: r3(Math.max(0, Math.min(1, 1 - r.erreur / (0.15 * prof)))),
    essais,
  };
}
