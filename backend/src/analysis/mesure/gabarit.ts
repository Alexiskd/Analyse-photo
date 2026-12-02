/**
 * Gabarit d'ébauche tiré du catalogue : chaque page fait 210 × 297 mm et chaque référence y est en taille réelle, donc
 * l'ébauche d'une page (sans creux) donne ses cotes exactes en mm :
 * - longueur cran de butée → pointe, largeur dos → haut de lame, longueur de la tête, hauteur du cran ;
 * - profil du haut et du bas de la lame (48 échantillons du cran à la pointe, en mm au-dessus du dos).
 *
 * Sur la photo d'une clé, le gabarit est posé sur la silhouette (échelle et position du cran cherchées par force
 * brute) : une clé taillée ne fait que PERDRE de la matière sous le haut du gabarit, jamais en gagner au-dessus ; le
 * cran doit monter au-dessus du haut de lame et la pointe s'arrêter au bout du gabarit. Le meilleur gabarit donne le
 * cran de butée, la pointe, la droite du dos (base de la lame) et la droite du haut de lame (ébauche non taillée).
 */
import type { Point } from '../analysis.types';
import type { KeyFrame, Segmentation } from './segmentation';
import { ProfilCle, profilCle } from './geometrie-cle';

/** Nombre d'échantillons du profil, du cran de butée à la pointe. */
export const N_ECH = 48;

export interface Gabarit {
  reference: string;
  /** Cran de butée → pointe, dos → haut de lame (ébauche), tête (bout de la tête → cran), cran au-dessus du haut. */
  longueurMm: number;
  largeurMm: number;
  teteMm: number;
  cranMm: number;
  /** Haut et bas de la lame au-dessus du dos (mm), N_ECH échantillons du cran à la pointe. */
  haut: number[];
  bas: number[];
}

export interface PlacementGabarit {
  reference: string;
  /** Écart moyen pondéré entre la silhouette et le gabarit (mm) ; plus petit = meilleur. */
  cout: number;
  confiance: number;
  /** Échelle trouvée en passant (px de la photo par mm). */
  pxParMm: number;
  butee: Point;
  tip: Point;
  /** Droite du dos (base de la lame) et droite du haut de lame de l'ébauche, du cran à la pointe (px de la photo). */
  dos: [Point, Point];
  haut: [Point, Point];
}

/** Coût au-delà duquel le gabarit n'est pas retenu (mm). */
export const COUT_MAX = 0.35;

const percentile = (v: number[], p: number) => {
  const s = v.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] : NaN;
};

/** Droite t = a + b·k par moindres carrés, points à plus de 2,5 MAD écartés (3 passes). */
function droite(pts: Array<[number, number]>): { a: number; b: number } | null {
  let cur = pts;
  let res: { a: number; b: number } | null = null;
  for (let it = 0; it < 3 && cur.length >= 5; it++) {
    let sk = 0, st = 0, skk = 0, skt = 0;
    for (const [k, t] of cur) (sk += k), (st += t), (skk += k * k), (skt += k * t);
    const n = cur.length, den = n * skk - sk * sk;
    const b = Math.abs(den) > 1e-9 ? (n * skt - sk * st) / den : 0;
    res = { a: (st - b * sk) / n, b };
    const r = cur.map(([k, t]) => Math.abs(t - (res!.a + res!.b * k)));
    const med = [...r].sort((x, y) => x - y)[r.length >> 1];
    const lim = Math.max(1, 2.5 * 1.4826 * med);
    const next = cur.filter((_, i) => r[i] <= lim);
    if (next.length === cur.length) break;
    cur = next;
  }
  return res;
}

/**
 * Profil de la silhouette dans un repère aligné sur le dos de la lame (colonnes de travail) : premier repère butée →
 * pointe, droite du dos ajustée, puis repère tourné sur cette droite. Cran et pointe rendus en colonnes.
 */
function repere(seg: Segmentation, f: KeyFrame, butee: Point, tip: Point) {
  const dx = tip[0] - butee[0], dy = tip[1] - butee[1], L = Math.hypot(dx, dy);
  if (!(L > 30)) return null;
  const ox = f.origin[0] * seg.scale, oy = f.origin[1] * seg.scale;
  const lire = (u: Point) => {
    let n: Point = [-u[1], u[0]];
    if (n[0] * f.n[0] + n[1] * f.n[1] < 0) n = [-n[0], -n[1]];
    const pc = profilCle(seg, { ...f, u, n });
    if (!pc) return null;
    const col = (p: Point) => (p[0] * seg.scale - ox) * u[0] + (p[1] * seg.scale - oy) * u[1] - pc.sMin;
    return { pc, u, n, kb: col(butee), kt: col(tip) };
  };
  const r0 = lire([dx / L, dy / L]);
  if (!r0) return null;
  const d0 = dosDe(r0.pc, r0.kb, r0.kt);
  if (!d0 || Math.abs(d0.b) < 1e-4) return r0;
  // Repère tourné sur le dos : X le long du dos (vers la pointe), Y perpendiculaire.
  const ang = Math.atan(d0.b);
  const c = Math.cos(ang), s = Math.sin(ang);
  const u: Point = [r0.u[0] * c + r0.n[0] * s, r0.u[1] * c + r0.n[1] * s];
  return lire(u) ?? r0;
}

/** Droite du dos (bas de la lame) entre 20 et 85 % du cran à la pointe : t = a + b·colonne. */
function dosDe(pc: ProfilCle, kb: number, kt: number) {
  const pts: Array<[number, number]> = [];
  for (let k = Math.ceil(kb + 0.2 * (kt - kb)); k < kt - 0.15 * (kt - kb) && k < pc.nb; k++) if (k >= 0 && Number.isFinite(pc.lo[k])) pts.push([k + 0.5, pc.lo[k]]);
  return droite(pts);
}

/**
 * Gabarit d'une ébauche sur une page du catalogue : cran de butée et pointe déjà placés, échelle de la page connue
 * (mm par px de la photo). null si la silhouette ne se lit pas.
 */
export function mesurerGabarit(seg: Segmentation, f: KeyFrame, butee: Point, tip: Point, mmPerPx: number, reference: string): Gabarit | null {
  const r = repere(seg, f, butee, tip);
  if (!r || !(mmPerPx > 0)) return null;
  const { pc, kb, kt } = r;
  const L = kt - kb;
  const dos = dosDe(pc, kb, kt);
  if (!dos) return null;
  const mm = mmPerPx / seg.scale;
  const dosAt = (k: number) => dos.a + dos.b * k;
  const haut: number[] = [], bas: number[] = [];
  for (let j = 0; j < N_ECH; j++) {
    const a = Math.max(0, Math.floor(kb + (j * L) / N_ECH)), b = Math.min(pc.nb, Math.ceil(kb + ((j + 1) * L) / N_ECH));
    let hi = -Infinity, lo = Infinity;
    for (let k = a; k < b; k++) {
      if (pc.hi[k] > hi) hi = pc.hi[k];
      if (pc.lo[k] < lo) lo = pc.lo[k];
    }
    const c = (a + b) / 2;
    haut.push(Number.isFinite(hi) ? r3((hi - dosAt(c)) * mm) : 0);
    bas.push(Number.isFinite(lo) ? r3((lo - dosAt(c)) * mm) : 0);
  }
  const largeurMm = percentile(haut.slice(Math.round(0.1 * N_ECH), Math.round(0.85 * N_ECH)), 0.9);
  if (!(largeurMm > 0)) return null;
  const w = Math.max(2, Math.round(0.05 * L));
  let headTop = -Infinity;
  for (let k = Math.max(0, Math.floor(kb) - w); k < Math.floor(kb); k++) if (pc.hi[k] > headTop) headTop = pc.hi[k];
  const cranMm = Number.isFinite(headTop) ? Math.max(0, (headTop - dosAt(kb)) * mm - largeurMm) : 0;
  return { reference, longueurMm: r3(L * mm), largeurMm: r3(largeurMm), teteMm: r3(Math.max(0, kb) * mm), cranMm: r3(cranMm), haut, bas };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Pose de chaque gabarit sur la silhouette d'une photo (placement automatique déjà fait : il donne le dos et la
 * largeur de lame de départ). Force brute sur l'échelle (± 8 %, pas de 1 %) et la position du cran (au pixel de
 * travail) ; le meilleur gabarit sous COUT_MAX est rendu.
 */
export function placerGabarit(seg: Segmentation, f: KeyFrame, butee: Point, tip: Point, gabarits: readonly Gabarit[]): PlacementGabarit | null {
  if (!gabarits.length) return null;
  const r = repere(seg, f, butee, tip);
  if (!r) return null;
  const { pc, kb, kt } = r;
  const dos = dosDe(pc, kb, kt);
  if (!dos) return null;
  const dosAt = (k: number) => dos.a + dos.b * k;
  const L0 = kt - kb;
  const larg: number[] = [];
  for (let k = Math.ceil(kb + 0.1 * L0); k < kb + 0.85 * L0 && k < pc.nb; k++) if (k >= 0 && Number.isFinite(pc.hi[k])) larg.push(pc.hi[k] - dosAt(k + 0.5));
  const W = percentile(larg, 0.9);
  if (!(W > 3)) return null;
  const { hi, lo, nb } = pc;
  const plein = (c: number) => c >= 0 && c < nb && Number.isFinite(hi[c]);
  let best: { g: Gabarit; k: number; s0: number; cout: number } | null = null;
  for (const g of gabarits) {
    if (!(g.largeurMm > 0 && g.longueurMm > 0) || g.haut.length !== N_ECH) continue;
    const k0 = W / g.largeurMm;
    // Clé entière visible : longueur totale de la silhouette proche de tête + lame du gabarit.
    const total = (g.teteMm + g.longueurMm) * k0;
    if (g.teteMm > 0 && (nb < 0.8 * total || nb > 1.2 * total)) continue;
    for (let e = -8; e <= 8; e++) {
      const k = k0 * (1 + e / 100);
      const Lpx = g.longueurMm * k;
      const s0Max = Math.min(nb - Lpx + 1, 0.75 * nb);
      for (let s0 = Math.max(2, Math.round(0.03 * nb)); s0 <= s0Max; s0++) {
        let cout = 0;
        for (let j = 0; j < N_ECH; j++) {
          const c = Math.floor(s0 + ((j + 0.5) * Lpx) / N_ECH);
          if (!plein(c)) {
            cout += 2;
            continue;
          }
          const d = (hi[c] - (dosAt(c + 0.5) + g.haut[j] * k)) / k;
          // Matière au-dessus du gabarit : interdite ; matière manquante dessous : un creux taillé, permis.
          cout += d > 0 ? 3 * d : 0.15 * Math.min(-d, 3);
        }
        // Cran : la tête monte au-dessus du haut de lame juste avant la butée, et plus du tout juste après (bords nets :
        // quatre lectures de 0,1 à 0,4 mm de chaque côté).
        let cranPen = 0;
        if (g.cranMm > 0.3) {
          const tHaut = dosAt(s0) + g.largeurMm * k, besoin = tHaut + 0.6 * g.cranMm * k;
          for (let q = 1; q <= 4; q++) {
            const av = Math.floor(s0 - 0.1 * q * k), ap = Math.floor(s0 + 0.1 * q * k);
            cranPen += plein(av) ? Math.min(3, Math.max(0, besoin - hi[av]) / k) : 2;
            if (plein(ap)) cranPen += Math.min(3, Math.max(0, hi[ap] - (tHaut + 0.15 * k)) / k);
          }
        }
        // Pointe : encore de la matière juste avant le bout du gabarit, plus du tout juste après (0,1 à 0,4 mm).
        let tipPen = 0;
        for (let q = 1; q <= 4; q++) {
          const ap = Math.floor(s0 + Lpx + 0.1 * q * k), av = Math.floor(s0 + Lpx - 0.1 * q * k);
          if (plein(ap)) tipPen += Math.min(3, (hi[ap] - lo[ap]) / k);
          if (!plein(av)) tipPen += 2;
        }
        cout = (cout + 2 * cranPen + 2 * tipPen) / (N_ECH + 16);
        if (!best || cout < best.cout) best = { g, k, s0, cout };
      }
    }
  }
  if (!best || best.cout > COUT_MAX) return null;
  const { g, k, s0, cout } = best;
  const s1 = s0 + g.longueurMm * k;
  const at = (c: number, t: number) => pc.toImg(pc.sMin + c, t);
  const tHaut = (c: number) => dosAt(c) + g.largeurMm * k;
  const j1 = N_ECH - 1;
  return {
    reference: g.reference,
    cout: r3(cout),
    confiance: r3(Math.max(0, 1 - cout / COUT_MAX)),
    pxParMm: r3(k / seg.scale),
    butee: at(s0, tHaut(s0)),
    tip: at(s1, dosAt(s1) + ((g.haut[j1] + g.bas[j1]) / 2) * k),
    dos: [at(s0, dosAt(s0)), at(s1, dosAt(s1))],
    haut: [at(s0, tHaut(s0)), at(s1, tHaut(s1))],
  };
}
