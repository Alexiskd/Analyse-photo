/**
 * Placement automatique du cran de butée et de la pointe de la clé (sans appui de l'utilisateur).
 *
 * Dans le repère de la clé (keyFrame : X de la tête vers la pointe, Y du dos vers les entailles), la silhouette
 * détourée est découpée en colonnes de 1 px le long de X ; pour chaque colonne on garde le haut (côté entailles).
 * - Pointe : colonne la plus avancée vers la pointe ; point = milieu de la silhouette sur ses 0,5 % finaux.
 * - Cran de butée : en remontant de la pointe vers la tête, première position où le haut de la clé dépasse
 *   nettement (≥ 20 % de la hauteur de lame, sur 3 colonnes de suite) le haut nominal de la lame : c'est
 *   l'épaulement côté entailles, qui bute contre le cylindre. Le haut nominal est le 90e centile des colonnes
 *   de lame (les entailles, plus basses, ne le tirent pas vers le bas).
 * Les deux points sont ensuite donnés au moteur d'axes X,Y (scaleFromEnds, mode « butée ») : mêmes accroches
 * et même axe X collé au bas de la tête qu'un placement manuel.
 */
import { Point } from '../analysis.types';
import { ScaleEnds, scaleFromEnds } from './scale-ends';
import { KeyFrame, Segmentation, keyFrame } from './segmentation';
import { Marche, MarcheKind, bestCran, marches } from './cran';
import { tipShape } from './pointe';
import { ProfilCran, affinerCran, cranSousOutils, scoreSousOutils } from './cran-sous-outils';

export interface KeyEnds {
  /** Axes X,Y du cran de butée à la pointe (comme après deux appuis manuels). */
  ends: ScaleEnds;
  /** Cran de butée et pointe trouvés, en pixels de la photo originale. */
  butee: Point;
  tip: Point;
  /** Épaulement net trouvé (sinon cran de butée estimé au tiers de la longueur, côté tête). */
  shoulderFound: boolean;
  /** Confiance 0 → 1 (netteté de l'épaulement). */
  confidence: number;
  /**
   * Outil « à cran » : caractéristiques et score de la marche retenue comme cran de butée (null : estimation), avec les
   * notes de ses dix sous-outils (cran-sous-outils.ts) et le déplacement du positionnement fin (colonnes de travail).
   */
  cran?: { features: number[]; score: number; sousOutils?: number[]; affinage?: number } | null;
  /** Marches du profil du haut classées (cran / dent / creux), position en fraction de la longueur. */
  marches?: Array<{ pos: number; kind: MarcheKind; score: number }>;
  /** Outil 5 : forme du bout (effilement, largeur du bout, symétrie, longueur effilée), voir pointe.ts. */
  bout?: number[];
}

export interface KeyEndsOptions {
  /** Repère de la clé à utiliser (ex. axe aligné sur le dos de la lame) ; sinon keyFrame(seg). */
  frame?: KeyFrame;
  /** Perceptron « cran/est-cran » : probabilité qu'une marche soit le cran de butée (null s'il n'a rien appris). */
  scorer?: (features: number[]) => number | null;
  /** Perceptron « cran/sous-outils » : probabilité de cran d'après les dix sous-outils (null s'il n'a rien appris). */
  scorerSousOutils?: (notes: number[]) => number | null;
}

const percentile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] : NaN;
};

export function autoKeyEnds(seg: Segmentation, opts: KeyEndsOptions = {}): KeyEnds | null {
  const f = opts.frame ?? keyFrame(seg);
  if (!f) return null;
  const { width: w, height: h, labels, scale } = seg;
  const [ux, uy] = f.u;
  const [nx, ny] = f.n;
  const ox = f.origin[0] * scale, oy = f.origin[1] * scale;
  // Silhouette dans le repère de la clé (px de travail).
  let sMin = Infinity, sMax = -Infinity;
  const ss: number[] = [], ts: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== f.componentId) continue;
      const s = (x - ox) * ux + (y - oy) * uy;
      const t = (x - ox) * nx + (y - oy) * ny;
      ss.push(s);
      ts.push(t);
      if (s < sMin) sMin = s;
      if (s > sMax) sMax = s;
    }
  }
  const L = sMax - sMin;
  if (!(L > 20)) return null;
  const nb = Math.floor(L) + 1;
  const hi = new Float64Array(nb).fill(-Infinity), lo = new Float64Array(nb).fill(Infinity);
  for (let i = 0; i < ss.length; i++) {
    const k = Math.min(nb - 1, Math.floor(ss[i] - sMin));
    if (ts[i] > hi[k]) hi[k] = ts[i];
    if (ts[i] < lo[k]) lo[k] = ts[i];
  }
  const toImg = (s: number, t: number): Point => [(ox + s * ux + t * nx) / scale, (oy + s * uy + t * ny) / scale];

  // Pointe : milieu de la silhouette sur les 0,5 % finaux (au moins 2 px).
  const tipFrom = sMax - Math.max(2, 0.005 * L);
  let tSum = 0, tN = 0;
  for (let i = 0; i < ss.length; i++) if (ss[i] >= tipFrom) { tSum += ts[i]; tN++; }
  const tip = toImg(sMax, tN ? tSum / tN : 0);

  // Lame : 50 % à 88 % de la longueur depuis la tête.
  const bladeHi: number[] = [], bladeLo: number[] = [];
  for (let k = Math.floor(0.5 * nb); k < Math.floor(0.88 * nb); k++) {
    if (!Number.isFinite(hi[k])) continue;
    bladeHi.push(hi[k]);
    bladeLo.push(lo[k]);
  }
  let top = percentile(bladeHi, 0.9);
  const bottom = percentile(bladeLo, 0.5);
  let H = top - bottom;
  let shoulder = -1;
  let rise = 0;
  /** En remontant de la pointe : première colonne nettement au-dessus du haut de lame `t` (3 colonnes de suite). */
  const firstAbove = (t: number, hh: number, margin: number): number => {
    const above = (k: number) => Number.isFinite(hi[k]) && hi[k] > t + margin * hh;
    for (let k = Math.floor(0.88 * nb); k >= Math.floor(0.03 * nb) + 2; k--) if (above(k) && above(k - 1) && above(k - 2)) return k;
    return -1;
  };
  const riseAt = (k: number, t: number, hh: number) => {
    // Netteté : hauteur de la tête au-dessus de la lame, sur 5 % de longueur après l'épaulement.
    const headTop = Math.max(...Array.from(hi.subarray(Math.max(0, k - Math.ceil(0.05 * nb)), k + 1)).filter(Number.isFinite));
    return (headTop - t) / hh;
  };
  /** Face raide en k : montée d'au moins 15 % de la hauteur de lame en 1,5 % de longueur (cran), pas un flanc de dent. */
  const steepAt = (k: number, hh: number) => {
    const w = Math.max(2, Math.round(0.015 * nb));
    const before = Math.max(...Array.from(hi.subarray(Math.max(0, k - w), k + 1)).filter(Number.isFinite));
    const after = percentile(Array.from(hi.subarray(k + 1, Math.min(nb, k + 1 + 2 * w))).filter(Number.isFinite), 0.5);
    return before - after >= 0.15 * hh;
  };
  let steepCran = false;
  if (Number.isFinite(H) && H > 2) {
    const k1 = firstAbove(top, H, 0.2);
    if (k1 >= 0) {
      shoulder = k1 + 1;
      rise = riseAt(k1, top, H);
      steepCran = k1 + 1 < 0.7 * nb && steepAt(k1, H);
      // Deuxième passe : sur les clés à col (tête → col plus haut que la lame → marche) ou à cran en crochet après
      // un col, le col ou le crochet tombe dans la fenêtre « lame » et gonfle le haut nominal : la première passe
      // s'arrête alors à la jonction tête / lame, trop vers la tête (rapport des scans : butée « trop vers la tête »
      // 26 fois sur 54). Le haut de lame est donc remesuré loin de ce premier arrêt (les 60 % de lame côté pointe),
      // puis on cherche une marche plus proche de la pointe. Elle n'est retenue que si sa face est RAIDE (montée
      // d'au moins 15 % de la hauteur de lame en 1,5 % de longueur) : le flanc en pente d'une dent ne l'est pas.
      const from = Math.floor(shoulder + 0.4 * (0.9 * nb - shoulder)), to = Math.floor(0.9 * nb);
      const hi2: number[] = [], lo2: number[] = [];
      for (let k = from; k < to; k++) if (Number.isFinite(hi[k])) { hi2.push(hi[k]); lo2.push(lo[k]); }
      if (hi2.length >= 8) {
        const top2 = percentile(hi2, 0.9), H2 = top2 - percentile(lo2, 0.5);
        const k2 = H2 > 2 && top2 < top - 0.05 * H2 ? firstAbove(top2, H2, 0.15) : -1;
        if (k2 >= 0 && k2 + 1 > shoulder + 0.04 * nb && k2 + 1 < 0.7 * nb) {
          if (steepAt(k2, H2)) {
            shoulder = k2 + 1;
            top = top2;
            H = H2;
            rise = riseAt(k2, top, H);
            steepCran = true;
          }
        }
      }
    }
  }
  // Outil « à cran » : chaque marche du profil du haut est classée cran / dent / creux. La marche « cran » au meilleur
  // score remplace l'épaulement de la règle quand elle est nettement meilleure (ou quand la règle n'a rien trouvé).
  const list: Marche[] = Number.isFinite(top) ? marches(hi, lo, nb, top, H, opts.scorer) : [];
  // Dix sous-outils du cran : chaque marche reçoit leurs notes ; leur note d'ensemble (règle fixe, mêlée pour moitié au
  // perceptron « cran/sous-outils » dès qu'il a appris) compte pour 35 % de son score de cran.
  const profil: ProfilCran = { hi, lo, nb, top, H, regle: shoulder };
  const notes = new Map<Marche, number[]>();
  for (const m of list) {
    const v = cranSousOutils(profil, m.k);
    notes.set(m, v);
    const regle = scoreSousOutils(v);
    const p = opts.scorerSousOutils?.(v) ?? null;
    m.score = Math.round((0.65 * m.score + 0.35 * (p === null ? regle : 0.5 * regle + 0.5 * p)) * 1000) / 1000;
    if (m.score >= 0.5) m.kind = 'cran';
    else if (m.kind === 'cran') m.kind = m.features[2] < -0.25 ? 'creux' : 'dent';
  }
  const best = bestCran(list);
  const win = Math.max(3, Math.round(0.05 * nb));
  const atRule = shoulder > 0 ? list.find((m) => Math.abs(m.k - shoulder) <= win) ?? null : null;
  let chosen: Marche | null = atRule;
  // Un cran à face raide (crochet, marche du col) est gardé : la jonction tête / col, plus haute et mieux « tenue »,
  // aurait toujours un meilleur score de marche et ramènerait la butée vers la tête. Sans face raide (la règle s'est
  // arrêtée sur le flanc d'une dent), la meilleure marche « cran » peut la remplacer.
  if (!steepCran && best && (!atRule || best.score > atRule.score + 0.1)) {
    chosen = best;
    shoulder = best.k;
    const headTop = Math.max(...Array.from(hi.subarray(Math.max(0, best.k - win), best.k)).filter(Number.isFinite));
    rise = Number.isFinite(headTop) ? (headTop - top) / H : rise;
  }
  const shoulderFound = shoulder > 0.05 * nb && shoulder < 0.7 * nb;
  // Positionnement fin : pied de la face du cran, interpolé entre deux colonnes (sous-outil de positionnement).
  const fine = shoulderFound ? affinerCran(profil, shoulder) : shoulder;
  const sButee = shoulderFound ? sMin + fine : sMin + L / 3;
  const butee = toImg(sButee, Number.isFinite(top) ? top : 0);

  const ends = scaleFromEnds(seg, butee, tip, null, 'butee');
  if (!ends) return null;
  const base = shoulderFound ? Math.min(1, 0.5 + rise) : 0.3;
  // Confiance : moyenne de la netteté de l'épaulement et du score « cran » de la marche retenue.
  const confidence = Math.round((chosen && shoulderFound ? (base + chosen.score) / 2 : base) * 100) / 100;
  return {
    ends,
    butee,
    tip,
    shoulderFound,
    confidence,
    cran: chosen && shoulderFound ? { features: chosen.features, score: chosen.score, sousOutils: notes.get(chosen) ?? cranSousOutils(profil, shoulder), affinage: Math.round((fine - shoulder) * 10) / 10 } : null,
    marches: list.map((m) => ({ pos: Math.round((m.k / nb) * 1000) / 1000, kind: m.kind, score: m.score })),
    bout: tipShape(hi, lo, nb),
  };
}

/**
 * Bas de la tête de la clé : décalage le long de Y (px de la photo originale, depuis l'origine du keyFrame)
 * du point le plus bas de la tête (côté dos, opposé aux entailles). Minimum robuste (3e plus basse colonne)
 * sur les colonnes de la tête, avant l'épaulement (ou le premier tiers sans épaulement net).
 * L'ombre portée sous la lame ne compte pas : les repères et l'axe X s'y posent au lieu du bas de l'ombre.
 */
export function headBottomOffset(seg: Segmentation, f = keyFrame(seg)): number | null {
  if (!f) return null;
  const { width: w, height: h, labels, scale } = seg;
  const [ux, uy] = f.u;
  const [nx, ny] = f.n;
  const ox = f.origin[0] * scale, oy = f.origin[1] * scale;
  const sMin = f.xMin * scale, sMax = f.xMax * scale;
  const L = sMax - sMin;
  if (!(L > 20)) return null;
  const nb = Math.floor(L) + 1;
  const hi = new Float64Array(nb).fill(-Infinity), lo = new Float64Array(nb).fill(Infinity);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== f.componentId) continue;
      const s = (x - ox) * ux + (y - oy) * uy;
      const t = (x - ox) * nx + (y - oy) * ny;
      const k = Math.min(nb - 1, Math.max(0, Math.floor(s - sMin)));
      if (t > hi[k]) hi[k] = t;
      if (t < lo[k]) lo[k] = t;
    }
  }
  const shoulder = shoulderIndex(hi, lo, nb);
  const end = shoulder > 0 ? shoulder : Math.floor(nb / 3);
  const mins: number[] = [];
  for (let k = 0; k < end; k++) if (Number.isFinite(lo[k])) mins.push(lo[k]);
  if (mins.length < 5) return null;
  mins.sort((a, b) => a - b);
  return mins[Math.min(2, mins.length - 1)] / scale;
}

/** Indice de colonne de l'épaulement (haut de la clé nettement au-dessus du haut de la lame), ou −1. */
export function shoulderIndex(hi: Float64Array, lo: Float64Array, nb: number): number {
  const bladeHi: number[] = [], bladeLo: number[] = [];
  for (let k = Math.floor(0.5 * nb); k < Math.floor(0.88 * nb); k++) {
    if (!Number.isFinite(hi[k])) continue;
    bladeHi.push(hi[k]);
    bladeLo.push(lo[k]);
  }
  const top = percentile(bladeHi, 0.9);
  const H = top - percentile(bladeLo, 0.5);
  if (!(H > 2)) return -1;
  const above = (k: number) => Number.isFinite(hi[k]) && hi[k] > top + 0.2 * H;
  for (let k = Math.floor(0.88 * nb); k >= Math.floor(0.03 * nb) + 2; k--) {
    if (above(k) && above(k - 1) && above(k - 2)) {
      const sh = k + 1;
      return sh > 0.05 * nb && sh < 0.7 * nb ? sh : -1;
    }
  }
  return -1;
}


/**
 * Axe X collé à la clé : pour un axe de direction u (normale n, vers les entailles) passant par `origin`, décalage
 * le long de n qui rend l'axe tangent au bas de la tête de la clé (côté s < 0 du cran de butée ; toute la clé s'il
 * n'y a pas de tête de ce côté). Minimum robuste : 3e plus basse colonne de 1 px (un pixel isolé ne compte pas).
 * L'ombre portée sous la lame (côté s > 0) n'est pas prise en compte.
 */
export function bottomTangent(seg: Segmentation, origin: [number, number], u: [number, number], n: [number, number]): number | null {
  const f = keyFrame(seg);
  if (!f) return null;
  const { width: w, height: h, labels, scale } = seg;
  const lu = Math.hypot(u[0], u[1]) || 1, ln = Math.hypot(n[0], n[1]) || 1;
  const [ux, uy] = [u[0] / lu, u[1] / lu];
  const [nx, ny] = [n[0] / ln, n[1] / ln];
  const head = new Map<number, number>(), all = new Map<number, number>();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== f.componentId) continue;
      const px = x / scale - origin[0], py = y / scale - origin[1];
      const s = px * ux + py * uy, t = px * nx + py * ny;
      const k = Math.floor(s);
      if (!(all.get(k)! <= t)) all.set(k, t);
      if (s < 0 && !(head.get(k)! <= t)) head.set(k, t);
    }
  }
  const cols = head.size >= 5 ? head : all;
  if (cols.size < 5) return null;
  const mins = [...cols.values()].sort((a, b) => a - b);
  return mins[Math.min(2, mins.length - 1)];
}

/** Droite t = a + b·s dans le repère (origine, u, n) de l'échelle, avec ses extrémités en px de la photo. */
export interface BordTete {
  a: number;
  b: number;
  seg: [Point, Point];
  /** Colonnes de la tête gardées pour l'ajustement. */
  colonnes: number;
}

/** Droite t = a + b·s ajustée par moindres carrés, points écartés au-delà de 2,5 MAD, 3 passes. */
function droiteRobuste(pts: Array<[number, number]>): { a: number; b: number; n: number } | null {
  let cur = pts;
  let res: { a: number; b: number; n: number } | null = null;
  for (let it = 0; it < 3 && cur.length >= 5; it++) {
    let ss = 0, st = 0, sss = 0, sst = 0;
    for (const [s, t] of cur) (ss += s), (st += t), (sss += s * s), (sst += s * t);
    const n = cur.length, den = n * sss - ss * ss;
    const b = Math.abs(den) > 1e-9 ? (n * sst - ss * st) / den : 0;
    const a = (st - b * ss) / n;
    res = { a, b, n };
    const r = cur.map(([s, t]) => Math.abs(t - (a + b * s)));
    const med = [...r].sort((x, y) => x - y)[r.length >> 1];
    const lim = Math.max(1, 2.5 * 1.4826 * med);
    const next = cur.filter((_, k) => r[k] <= lim);
    if (next.length === cur.length) break;
    cur = next;
  }
  return res;
}

const quantile = (v: number[], q: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.max(0, Math.min(s.length - 1, Math.round(q * (s.length - 1))))];
};

/**
 * Haut et bas de la tête de la clé (outil de détection de la tête), pour toute forme de tête (ronde, carrée, à
 * oreilles…) :
 * 1) direction de la clé prise sur la LAME : droite ajustée sur le bord bas de la lame (le dos, droit), entre 20 et
 *    85 % de la longueur (ni le cran ni le biseau de la pointe) ;
 * 2) dans ce repère redressé, haut et bas de la tête = droites tangentes à la tête (points extrêmes, à 0,03 % près),
 *    parallèles à la lame — donc parallèles entre elles quelle que soit la forme de la tête.
 * Le bas de la tête sert d'axe X. Résultat exprimé dans le repère donné (origine au cran, u, n vers les dents) :
 * t = a + b·s (b commun : pente de la lame), debutTete = bout de la tête le long du nouvel axe (< 0) ; lame = dos de
 * la lame (même forme), d'où partent le profil dense et la barre « Côté bas lame ».
 * `corr` : affinage appris dans cleservia (perceptrons « tete/inclinaison » et « tete/decalage ») — pente ajoutée à
 * celle de la lame (les deux bords restent parallèles) et bas de la tête glissé d'une fraction de la hauteur de tête.
 */
export function bordsTete(seg: Segmentation, origin: Point, u: Point, n: Point, corr: { pente?: number; decalage?: number } = {}): { bas: BordTete; haut: BordTete; debutTete: number; lame: { a: number; b: number; colonnes: number } } | null {
  const f = keyFrame(seg);
  if (!f) return null;
  const { width: w, height: h, labels, scale } = seg;
  const lu = Math.hypot(u[0], u[1]) || 1, ln = Math.hypot(n[0], n[1]) || 1;
  const [ux, uy] = [u[0] / lu, u[1] / lu];
  const [nx, ny] = [n[0] / ln, n[1] / ln];
  // Pixels de la clé dans le repère donné (px de la photo).
  const S: number[] = [], T: number[] = [];
  const lo = new Map<number, number>();
  let sMax = -Infinity;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== f.componentId) continue;
      const px = x / scale - origin[0], py = y / scale - origin[1];
      const s = px * ux + py * uy, t = px * nx + py * ny;
      S.push(s), T.push(t);
      if (s > sMax) sMax = s;
      const k = Math.floor(s);
      if (s > 0 && !(lo.get(k)! <= t)) lo.set(k, t);
    }
  }
  if (!(sMax > 20)) return null;
  // 1) Bord bas de la lame (dos) → direction de la clé.
  const dos = [...lo.entries()].filter(([k]) => k >= 0.2 * sMax && k <= 0.85 * sMax).map(([k, t]) => [k + 0.5, t] as [number, number]);
  const fl = droiteRobuste(dos);
  if (!fl) return null;
  const b = fl.b + (Number.isFinite(corr.pente) ? corr.pente! : 0);
  const lb = Math.hypot(1, b);
  const vb: Point = [(ux + b * nx) / lb, (uy + b * ny) / lb];
  let wb: Point = [-vb[1], vb[0]];
  if (wb[0] * nx + wb[1] * ny < 0) wb = [-wb[0], -wb[1]];
  // 2) Repère redressé (origine au cran) : tête = s' < 0 ; tangentes haute et basse.
  const sp: number[] = [], tp: number[] = [];
  for (let k = 0; k < S.length; k++) {
    const px = S[k] * ux + T[k] * nx, py = S[k] * uy + T[k] * ny;
    const s2 = px * vb[0] + py * vb[1];
    if (s2 >= -1) continue;
    sp.push(s2), tp.push(px * wb[0] + py * wb[1]);
  }
  if (sp.length < 50) return null;
  const cHaut = quantile(tp, 0.9997);
  const cBas0 = quantile(tp, 0.0003);
  const cBas = cBas0 + (Number.isFinite(corr.decalage) ? corr.decalage! : 0) * (cHaut - cBas0);
  const debutTete = quantile(sp, 0.002);
  // Droites t = a + b·s dans le repère donné : point de la droite redressée t' = c à s = 0 (le long de n).
  const aDe = (c: number) => {
    // Point Q = origine + c·wb, droite Q + λ·vb ; s(Q + λ·vb) = 0.
    const qs = c * (wb[0] * ux + wb[1] * uy), qt = c * (wb[0] * nx + wb[1] * ny);
    const vs = vb[0] * ux + vb[1] * uy, vt = vb[0] * nx + vb[1] * ny;
    const lam = -qs / (vs || 1e-9);
    return qt + lam * vt;
  };
  const at = (s2: number, t2: number): Point => [origin[0] + s2 * vb[0] + t2 * wb[0], origin[1] + s2 * vb[1] + t2 * wb[1]];
  const bord = (c: number): BordTete => ({ a: aDe(c), b, seg: [at(debutTete, c), at(0, c)], colonnes: sp.length });
  return { bas: bord(cBas), haut: bord(cHaut), debutTete, lame: { a: fl.a, b, colonnes: fl.n } };
}
