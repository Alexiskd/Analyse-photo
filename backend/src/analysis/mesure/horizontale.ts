/**
 * Outil « horizontale » : met la lame à l'horizontale que la clé ait un seul bord à dent (dos droit en bas) ou deux
 * (clé à double profil : des dents en haut ET en bas, donc plus de dos droit à suivre).
 *
 * La droite du dos (bottom-align.ts) reste la référence quand le bas de la lame est un dos droit : elle est précise au
 * centième de degré, et c'est la seule droite que les dents ne faussent pas (sur une clé taillée, les sommets du haut
 * ne sont pas alignés sur la lame : ils dépendent de la taille). Mais sur une clé à double profil, le bas a lui aussi
 * des dents : la droite du dos suit alors des creux ou des sommets et penche. Dix sous-outils regardent donc la lame
 * autrement — six donnent chacun une direction, quatre notent le détourage des deux bords :
 *
 *  1. droite du dos                — bas de la lame, ajustement robuste (la référence d'une clé à un profil) ;
 *  2. sommets du bas               — droite par les points les plus bas du bord du bas (sommets des dents du bas) ;
 *  3. sommets du haut              — droite par les sommets des dents du haut ;
 *  4. bissectrice des sommets      — moyenne des deux précédentes : les tailles du haut et du bas se compensent ;
 *  5. ligne médiane                — droite par le milieu de la lame (haut + bas) ÷ 2 ;
 *  6. axe principal                — axe d'allongement de la matière de la lame (moments) ;
 *  7. bord du bas net              — le bas suit une droite (ni dents, ni ombre, ni rognage) ;
 *  8. bord du haut net             — les sommets du haut sont alignés ;
 *  9. bas à dents                  — le bord du bas porte des dents (au moins trois sommets francs, bord très irrégulier) ;
 * 10. accord des droites           — bissectrice, ligne médiane et axe principal disent la même chose.
 *
 * Décision : « le dos est-il fiable ? » = 1 − note « bas à dents », mêlée pour moitié au perceptron
 * « horizontale/dos-fiable » dès qu'il a appris. Fiable (clé à un profil) → droite du dos, inchangée. Sinon (double
 * profil) → médiane pondérée des trois droites symétriques (4, 5, 6), que les dents des deux bords faussent le moins ;
 * la ligne du bas devient la tangente aux sommets du bas (dents les plus basses).
 */
import type { Point } from '../analysis.types';
import { BottomAlign, bottomAlign } from './bottom-align';
import type { KeyFrame, Segmentation } from './segmentation';

export const HORIZONTALE_SOUS_OUTILS = [
  'droite du dos',
  'sommets du bas',
  'sommets du haut',
  'bissectrice des sommets',
  'ligne médiane',
  'axe principal',
  'bord du bas net',
  'bord du haut net',
  'bas à dents',
  'accord des droites',
];

export interface Horizontale extends BottomAlign {
  /** dos : droite du dos gardée ; consensus : médiane pondérée des droites symétriques (bas à dents, double profil). */
  source: 'dos' | 'consensus';
  /** Probabilité que la droite du dos soit la bonne référence (0 → 1). */
  dosFiable: number;
  /** Confiance dans l'horizontale retenue (0 → 1). */
  confiance: number;
  /** Les dix sous-outils, entre 0 et 1 : directions (0,5 = 0°, ± 5° d'un bord à l'autre), puis notes. */
  sousOutils: number[];
  /** Direction de chaque estimateur en degrés par rapport à l'axe X du repère (null : non mesurable). */
  anglesDeg: Array<number | null>;
}

const c01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const deg = (pente: number) => (Math.atan(pente) * 180) / Math.PI;
const centile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] : NaN;
};

/** Droite y = a + b·x par moindres carrés robustes (points à plus de 2,5 × l'écart médian retirés, deux fois). */
export function droiteRobuste(xs0: number[], ys0: number[], tol = 0.75): { a: number; b: number; residu: number; gardes: number } | null {
  let xs = xs0, ys = ys0;
  if (xs.length < 3) return null;
  let a = 0, b = 0;
  for (let pass = 0; pass < 3; pass++) {
    const n = xs.length;
    const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
    let sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) {
      sxy += (xs[i] - mx) * (ys[i] - my);
      sxx += (xs[i] - mx) ** 2;
    }
    b = sxx > 0 ? sxy / sxx : 0;
    a = my - b * mx;
    if (pass === 2) break;
    const res = xs.map((x, i) => Math.abs(ys[i] - (a + b * x)));
    const lim = Math.max(tol, 2.5 * centile(res, 0.5));
    const keep = res.map((r) => r <= lim);
    const x2 = xs.filter((_, i) => keep[i]), y2 = ys.filter((_, i) => keep[i]);
    if (x2.length < 3) break;
    xs = x2;
    ys = y2;
  }
  const residu = xs.reduce((s, x, i) => s + Math.abs(ys[i] - (a + b * x)), 0) / xs.length;
  return { a, b, residu, gardes: xs.length };
}

/** Sommets d'un profil (maxima locaux dépassant leurs voisins d'au moins `prom`), un par bosse. */
export function sommets(v: number[], prom: number, w: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < v.length - 1; i++) {
    if (!Number.isFinite(v[i])) continue;
    let max = true, minL = v[i], minR = v[i];
    for (let j = Math.max(0, i - w); j <= Math.min(v.length - 1, i + w); j++) if (Number.isFinite(v[j]) && v[j] > v[i]) max = false;
    if (!max) continue;
    for (let j = Math.max(0, i - 3 * w); j < i; j++) if (Number.isFinite(v[j])) minL = Math.min(minL, v[j]);
    for (let j = i + 1; j <= Math.min(v.length - 1, i + 3 * w); j++) if (Number.isFinite(v[j])) minR = Math.min(minR, v[j]);
    // Plateau : un seul sommet (le premier), et au moins un côté qui redescend.
    if (Math.max(v[i] - minL, v[i] - minR) >= prom && (!out.length || i - out[out.length - 1] > w)) out.push(i);
  }
  return out;
}

/** Médiane pondérée. */
function medianePonderee(vals: Array<[number, number]>): number {
  const s = vals.filter(([, w]) => w > 0).sort((a, b) => a[0] - b[0]);
  const total = s.reduce((t, [, w]) => t + w, 0);
  let acc = 0;
  for (const [v, w] of s) {
    acc += w;
    if (acc >= total / 2) return v;
  }
  return s.length ? s[s.length - 1][0] : 0;
}

/**
 * Horizontale de la lame entre `fromX` et `toX` (abscisses le long de l'axe X du repère, px de la photo ; par défaut
 * 40 % → 90 % de la longueur). `scorer` : perceptron « horizontale/dos-fiable » (null tant qu'il n'a rien appris).
 * null si la lame est trop courte.
 */
export function horizontale(seg: Segmentation, f: KeyFrame, fromX?: number, toX?: number, scorer?: (x: number[]) => number | null): Horizontale | null {
  const { width: w, height: h, labels, scale } = seg;
  const len = f.xMax - f.xMin;
  const x0 = fromX ?? f.xMin + 0.4 * len, x1 = toX ?? f.xMin + 0.9 * len;
  if (!(x1 - x0 > 20)) return null;
  const dos = bottomAlign(seg, f, fromX, toX);
  const [ox, oy] = f.origin, [ux, uy] = f.u, [nx, ny] = f.n;
  const step = 1 / scale;
  const nb = Math.max(2, Math.ceil((x1 - x0) / step));
  const lo = new Float64Array(nb).fill(Infinity), hi = new Float64Array(nb).fill(-Infinity);
  // Moments de la matière (axe principal).
  let m = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (labels[row + x] !== f.componentId) continue;
      const px = (x + 0.5) / scale - ox, py = (y + 0.5) / scale - oy;
      const xu = px * ux + py * uy;
      if (xu < x0 || xu >= x1) continue;
      const yn = px * nx + py * ny;
      const k = Math.floor((xu - x0) / step);
      if (yn < lo[k]) lo[k] = yn;
      if (yn > hi[k]) hi[k] = yn;
      m++;
      sx += xu;
      sy += yn;
      sxx += xu * xu;
      syy += yn * yn;
      sxy += xu * yn;
    }
  }
  const xs: number[] = [], bas: number[] = [], haut: number[] = [];
  for (let k = 0; k < nb; k++)
    if (Number.isFinite(lo[k]) && Number.isFinite(hi[k])) {
      xs.push(x0 + (k + 0.5) * step);
      bas.push(lo[k]);
      haut.push(hi[k]);
    }
  if (xs.length < 10) return dos ? { ...dos, source: 'dos', dosFiable: 1, confiance: 0.5, sousOutils: new Array(10).fill(0.5), anglesDeg: new Array(6).fill(null) } : null;
  const H = centile(haut, 0.9) - centile(bas, 0.1);
  if (!(H > 2 * step)) return null;
  const tol = 0.75 * step;
  const win = Math.max(2, Math.round(0.02 * xs.length));
  const net = (residu: number) => Math.exp(-(residu / H) / 0.02);

  // 1. Droite du dos.
  const dDos = droiteRobuste(xs, bas, tol);
  // 2 et 3. Sommets du bas (points les plus bas) et du haut : au moins trois sommets francs (8 % de la hauteur de lame)
  // pour une droite ; un bord crénelé par les pixels ne fait pas de sommet.
  const iBas = sommets(bas.map((v) => -v), 0.08 * H, win);
  const iHaut = sommets(haut, 0.08 * H, win);
  const dSomBas = iBas.length >= 3 ? droiteRobuste(iBas.map((i) => xs[i]), iBas.map((i) => bas[i]), tol) : null;
  const dSomHaut = iHaut.length >= 3 ? droiteRobuste(iHaut.map((i) => xs[i]), iHaut.map((i) => haut[i]), tol) : null;
  // 4. Bissectrice des sommets : les tailles du haut et du bas tirent en sens opposés, leur moyenne suit la lame.
  const penteBis = dSomBas && dSomHaut ? (dSomBas.b + dSomHaut.b) / 2 : null;
  // 5. Ligne médiane.
  const dMed = droiteRobuste(xs, haut.map((v, i) => (v + bas[i]) / 2), tol);
  // 6. Axe principal de la matière.
  const cxx = sxx / m - (sx / m) ** 2, cyy = syy / m - (sy / m) ** 2, cxy = sxy / m - (sx / m) * (sy / m);
  const penteAxe = Math.tan(0.5 * Math.atan2(2 * cxy, cxx - cyy));

  // 7 et 8. Netteté des deux bords (écart à leur droite, le crénelage d'un demi-pixel de travail ne compte pas).
  const basNet = dDos ? c01(net(Math.max(0, dDos.residu - 0.5 * step)) * (dDos.gardes / xs.length)) : 0;
  const dHaut = droiteRobuste(xs, haut, tol);
  const hautNet = dSomHaut ? c01(net(Math.max(0, dSomHaut.residu - 0.5 * step))) : dHaut ? c01(net(Math.max(0, dHaut.residu - 0.5 * step)) * (dHaut.gardes / xs.length)) : 0;
  // 9. Bas à dents : au moins trois sommets francs en bas, et un bord du bas très irrégulier autour de sa droite
  //    (étendue du 10e au 90e centile des écarts : 5 % de la hauteur de lame → 0, 13 % → 1).
  const ecarts = dDos ? xs.map((x, i) => bas[i] - (dDos.a + dDos.b * x)) : [];
  const rugosite = ecarts.length ? (centile(ecarts, 0.9) - centile(ecarts, 0.1)) / H : 0;
  const basDente = c01((iBas.length - 2) / 2) * c01((rugosite - 0.05) / 0.08);

  const pentes: Array<number | null> = [dDos?.b ?? null, dSomBas?.b ?? null, dSomHaut?.b ?? null, penteBis, dMed?.b ?? null, Number.isFinite(penteAxe) ? penteAxe : null];
  // Consensus des droites symétriques : bissectrice, ligne médiane, axe principal.
  const votes = (
    [
      [penteBis, penteBis === null ? 0 : 2 * net(((dSomBas?.residu ?? 0) + (dSomHaut?.residu ?? 0)) / 2) * Math.min(1, Math.min(iBas.length, iHaut.length) / 4)],
      [dMed?.b ?? null, dMed ? 2 * Math.exp(-(dMed.residu / H) / 0.05) : 0],
      [Number.isFinite(penteAxe) ? penteAxe : null, 1.5],
    ] as Array<[number | null, number]>
  ).filter((v): v is [number, number] => v[0] !== null && v[1] > 0);
  const consensus = medianePonderee(votes);
  // 10. Accord des droites symétriques : dispersion pondérée autour du consensus (0,6° → note 0,37).
  const sw = votes.reduce((t, [, q]) => t + q, 0);
  const disp = Math.sqrt(votes.reduce((t, [p, q]) => t + q * (deg(p) - deg(consensus)) ** 2, 0) / Math.max(1e-9, sw));
  const accord = c01(Math.exp(-disp / 0.6));

  const anglesDeg = pentes.map((p) => (p === null ? null : r3(deg(p))));
  const sousOutils = [...anglesDeg.map((a) => (a === null ? 0.5 : c01(0.5 + a / 10))), basNet, hautNet, basDente, accord].map(r3);

  // Le dos est-il fiable ? Oui tant que le bas n'a pas de dents.
  const regle = 1 - basDente;
  const p = scorer?.(sousOutils) ?? null;
  const dosFiable = r3(p === null ? regle : 0.5 * regle + 0.5 * p);
  if (dos && (dosFiable >= 0.5 || !votes.length)) return { ...dos, source: 'dos', dosFiable, confiance: r3(0.4 + 0.6 * basNet), sousOutils, anglesDeg };

  // Consensus : direction = u + b·n ; ligne du bas = tangente aux points les plus bas (2e centile, un pixel isolé écarté).
  const b = consensus;
  const dx = ux + b * nx, dy = uy + b * ny, dl = Math.hypot(dx, dy) || 1;
  const u: Point = [dx / dl, dy / dl];
  let n: Point = [-u[1], u[0]];
  if (n[0] * nx + n[1] * ny < 0) n = [-n[0], -n[1]];
  const a = centile(xs.map((x, i) => bas[i] - b * x), 0.02);
  const residus = xs.map((x, i) => Math.abs(bas[i] - (a + b * x)));
  const xm = (x0 + x1) / 2, ym = a + b * xm;
  return {
    u,
    n,
    correctionDeg: r3(deg(b)),
    residuPx: Math.round((residus.reduce((s, v) => s + v, 0) / residus.length) * 100) / 100,
    points: residus.filter((v) => v <= Math.max(tol, 0.04 * H)).length,
    point: [ox + xm * ux + ym * nx, oy + xm * uy + ym * ny],
    attendus: nb,
    source: 'consensus',
    dosFiable,
    confiance: r3(accord * Math.min(1, sw / 3)),
    sousOutils,
    anglesDeg,
  };
}
