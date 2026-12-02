/**
 * Profil dense de la lame : entre le cran de butée (X = 0) et la pointe (X = longueur), un repère parallèle à Y
 * (perpendiculaire à l'axe X, l'horizontale de la clé) tous les `step` px, du bas du découpage de la clé au contour
 * des entailles (bords affinés sur le pixel derrière). Les hauteurs restent mesurées depuis l'axe X. Toute la surface de la lame est couverte ; les hauteurs mesurées donnent les creux et leurs
 * statistiques (nombre, profondeur moyenne / médiane / min / max / écart-type, largeur, espacement, surface retirée).
 */
import { NiveauxBords, niveauxBords } from './bords-sous-outils';
import { Dent, dentsDuBord, sommetsDents } from './dents';
import { Point } from '../analysis.types';
import { Segmentation, keyFrame, refineEdge, refineEdgeBehind } from './segmentation';
import { Gray } from './vision';
import { creuxFeatures, creuxRule } from './creux-check';
import { doubleFeatures, doubleRule } from './double-profil';
import { rugosite } from './geometrie-cle';
import { EstimationCreux, FusionCreux, ProfilFiltre, fusionnerCreux } from './creux-fusion';
import { AjustementGlobal, GrilleCreux, ajustementGlobal, grilleCreux } from './creux-global';

export interface DenseRequest {
  /** Origine des axes (cran de butée, sur l'axe X), axe X (u) et axe Y (n), longueur cran → pointe (px). */
  origin: Point;
  u: Point;
  n: Point;
  lengthPx: number;
  /** Pas entre deux repères (px, défaut 1 : un repère par pixel). */
  stepPx?: number;
  mmPerPx?: number | null;
  /** Échelle de l'axe Y (profondeurs) ; défaut mmPerPx. */
  mmPerPxY?: number | null;
  /** Sensibilité des creux apprise du questionnaire (× seuil de proéminence ; défaut 1). */
  creuxSensitivity?: number;
  /**
   * Lot 9 : position de la droite du dos de la lame le long de Y depuis l'origine (px), si connue (outil 6). Sur la
   * lame, un pied de repère trouvé SOUS cette droite (ombre, halo) y est ramené : le dos est rectiligne.
   */
  dosT?: number | null;
  /** Gabarit du catalogue : haut de lame de l'ébauche non taillée le long de Y depuis l'origine (px), si posé. */
  hautGabaritT?: number | null;
  /** Lot 10 : perceptron « creux/fiabilite » (entrées « creux ») ; null tant qu'il n'a rien appris. */
  creuxScorer?: (features: number[]) => number | null;
  /** Lot 11 : perceptron « reperes/position » : décalage du fond le long de X (fraction de la largeur du creux). */
  positionShift?: (features: number[]) => number | null;
  /** Outil « double profil » : perceptron « double/presence » (entrées DOUBLE_FEATURES) ; null tant qu'il n'a pas appris. */
  doubleScorer?: (features: number[]) => number | null;
}

export interface DenseLine {
  /** Position le long de X depuis le cran (px). */
  x: number;
  /** Pied du repère sur le bas du découpage de la clé et haut sur le contour des entailles (px de la photo). */
  base: Point;
  top: Point;
  /** Hauteur du contour des entailles au-dessus de l'axe X (sert au calcul des creux). */
  heightPx: number;
}

export interface Creux {
  index: number;
  /**
   * Bord où se trouve le creux : « haut » (bord à dent du côté des entailles, le seul d'une clé simple) ou « bas »
   * (second bord à dent d'une clé à double profil, à la place du côté plat).
   */
  profil?: 'haut' | 'bas';
  /** Début, fond et fin du creux le long de X (px depuis le cran). */
  xStartPx: number;
  xBottomPx: number;
  xEndPx: number;
  /** Fond du creux (px de la photo). */
  bottom: Point;
  depthPx: number;
  widthPx: number;
  /** Surface retirée (px²) : entre la hauteur nominale et le profil, sur la largeur du creux. */
  areaPx2: number;
  /** Lot 10 : caractéristiques « creux » et score de validation (0 → 1). */
  features?: number[];
  score?: number;
  /** Lot 11 : pied du repère sur la droite du dos de la lame, à l'aplomb du fond (px de la photo). */
  pied?: Point;
  /** Hauteur du fond au-dessus de la droite du dos (px, mm si l'échelle est connue) : profondeur depuis le côté plat. */
  hauteurDosPx?: number;
  hauteurDosMm?: number | null;
  /** Données de calibrage de la profondeur (sous-outils des repères). */
  calib?: { footT: number; shift: number; slopeL: number; slopeR: number };
  /** Profondeur réelle estimée (mm) : hauteur au-dessus du dos × correction des perceptrons « profondeur/* ». */
  profondeurReelleMm?: number | null;
  correctionPct?: number;
  /** Moyenne globale des filtres (nuage, noir et blanc, gradient, mi-niveau × V, minimum) : centre, dispersion, confiance. */
  fusion?: FusionCreux;
  /** Centre à plus de 25 % du pas de la grille des positions (faux creux ou creux mal placé possible). */
  horsGrille?: boolean;
  xMm: number | null;
  depthMm: number | null;
  widthMm: number | null;
}

export interface DenseStats {
  count: number;
  unit: 'mm' | 'px';
  /** Hauteur nominale de lame (non taillée) et hauteur moyenne mesurée. */
  nominal: number;
  meanHeight: number;
  depthMean: number;
  depthMedian: number;
  depthMin: number;
  depthMax: number;
  depthStd: number;
  widthMean: number;
  /** Espacement moyen entre fonds de creux consécutifs. */
  spacingMean: number;
  /** Surface retirée par les creux (mm² ou px²) et part de la surface de lame non taillée (%). */
  removedArea: number;
  removedPercent: number;
}

export interface DenseProfile {
  /** Fraise commune ajustée sur tous les creux du bord des entailles, et grille régulière de leurs positions. */
  fraise?: Omit<AjustementGlobal, 'creux'> | null;
  grille?: GrilleCreux | null;
  stepPx: number;
  lines: DenseLine[];
  creux: Creux[];
  /** Lot 10 : creux candidats écartés par le contrôle (score < 0,35). */
  ecartes?: Creux[];
  /** Lot 12 : hauteur de lame (px) utilisée pour les seuils (signature du type de clé). */
  bladeHPx?: number;
  /**
   * Clé à double profil : les deux bords parallèles sont taillés (au moins 2 creux validés sur chacun). Les bords sont
   * alors nommés « bord à dent 1 » (haut) et « bord à dent 2 » (bas) au lieu de « côté dent » / « côté plat », et la
   * profondeur de chaque creux se mesure de son point le plus profond à la dent la plus haute du bord opposé.
   */
  doubleProfil?: boolean;
  /** Noms des deux bords parallèles : [bord des entailles, bord opposé]. */
  bords?: [string, string];
  /**
   * Nombre de profils (bords à dent) : 1 = seulement le haut de la lame, 2 = haut et bas. Les repères en dépendent :
   * 1 profil → repères du côté plat (droite du dos) au contour du haut, creux du haut seulement ;
   * 2 profils → repères du contour du bas au contour du haut, creux des deux bords mesurés jusqu'au bord opposé.
   */
  nbProfils?: 1 | 2;
  /** Bords à dent retenus, dans l'ordre (haut, puis bas si double profil). */
  profils?: Array<'haut' | 'bas'>;
  /** Lignes des deux bords (« dent la plus haute », « côté plat » ou « bord à dent 2 ») et leurs dix sous-outils. */
  niveaux?: NiveauxBords;
  /** Outil « dents » : sommet et hauteur de chaque dent, bord du haut puis bord du bas (double profil). */
  dents?: Dent[];
  /** Outil « double profil » : caractéristiques du bas et probabilité d'un second bord à dent (0 → 1). */
  doubleFeatures?: number[];
  doubleProba?: number;
  doubleSource?: 'regle' | 'perceptron';
  stats: DenseStats;
  message: string;
}

const percentile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] : 0;
};
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function denseProfile(seg: Segmentation, gray: Gray, req: DenseRequest): DenseProfile | null {
  const kf = keyFrame(seg);
  if (!kf) return null;
  const { width: w, height: h, labels, scale } = seg;
  const lu = Math.hypot(req.u[0], req.u[1]) || 1, ln = Math.hypot(req.n[0], req.n[1]) || 1;
  const u: Point = [req.u[0] / lu, req.u[1] / lu];
  // Repères toujours PERPENDICULAIRES à la clé : n est la normale exacte de X (u), orientée comme celle reçue
  // (du dos vers les entailles), même si les axes reçus ne sont pas parfaitement orthogonaux.
  const side = -u[1] * (req.n[0] / ln) + u[0] * (req.n[1] / ln) >= 0 ? 1 : -1;
  const n: Point = [-u[1] * side, u[0] * side];
  const L = req.lengthPx;
  if (!(L > 10)) return null;
  const step = Math.max(0.5, Math.min(20, req.stepPx ?? 1));
  const inKey = (p: Point) => {
    const x = Math.round(p[0] * scale), y = Math.round(p[1] * scale);
    return x >= 0 && y >= 0 && x < w && y < h && labels[y * w + x] === kf.componentId;
  };
  // Recherche le long de Y : jusqu'à 1,5 × la hauteur de la clé au-dessus de l'axe X.
  const reach = Math.max(20, (kf.yMax - kf.yMin) * 1.5);
  const dt = Math.max(0.5, 0.5 / scale);
  const lines: DenseLine[] = [];
  // Bas de chaque repère AVANT le rappel sur la droite du dos : sert à reconnaître un second bord à dent.
  const rawLow: number[] = [];
  // Haut de chaque repère vu par chaque filtre séparément (masque noir et blanc, gradient, mi-niveau) : moyenne globale.
  const hMasque: number[] = [], hGradient: number[] = [], hMiNiveau: number[] = [];
  for (let x = 0; x <= L + 1e-6; x += step) {
    const base: Point = [req.origin[0] + x * u[0], req.origin[1] + x * u[1]];
    // En montant depuis l'axe X : premier point de métal (bas du découpage) et dernier (contour des entailles).
    let first = -1, last = -1;
    let seen = false;
    for (let t = 0; t <= reach; t += dt) {
      const p: Point = [base[0] + t * n[0], base[1] + t * n[1]];
      if (inKey(p)) { if (!seen) first = t; last = t; seen = true; }
      else if (seen && t - last > 6 * dt) break; // sortie nette du métal
    }
    if (last < 0) continue;
    // Limites exactes de la clé : chaque bord du découpage est affiné sur la photo en comparant le pixel de métal
    // au pixel « derrière » (hors du découpage), par le gradient de gris le long de Y.
    const det = fuseEdgeDetail(gray, base, n, last, scale, 1);
    const top: Point = [base[0] + det.t * n[0], base[1] + det.t * n[1]];
    // Bas : l'ombre (ou le halo) gardée sous la clé est traversée — le vrai bord est le pic de gradient le plus haut
    // dont la bande jusqu'au bas du découpage est lisse (ombre), sur au plus 35 % de la hauteur.
    const low = refineEdgeBehind(gray, [base[0] + first * n[0], base[1] + first * n[1]], -n[0], -n[1], 2 / scale + 1, Math.max(8 / scale + 4, 0.35 * (last - first)));
    const tOf = (q: Point) => (q[0] - base[0]) * n[0] + (q[1] - base[1]) * n[1];
    const height = tOf(top);
    // Le repère part du bas du découpage (pas de l'axe X) et s'arrête au contour des entailles.
    // Bas : départ au bord trouvé derrière l'ombre (ou au bas du découpage), puis même fusion de méthodes qu'en haut
    // (découpage / gradient / mi-niveau) : le repère s'arrête exactement à la limite de la clé.
    const t0 = tOf(low) >= 0 && tOf(low) < height ? tOf(low) : Math.max(0, first);
    let tb = Math.min(height, Math.max(0, fuseEdge(gray, base, n, t0, scale, -1)));
    const tbRaw = tb;
    // Lot 9 : sur la lame, le pied ne descend pas sous la droite du dos (ombre gardée) ; une encoche AU-DESSUS reste.
    if (req.dosT !== null && req.dosT !== undefined && x > 0.05 * L && tb < req.dosT - 1.5 / scale) tb = Math.max(0, Math.min(height, req.dosT));
    const bottom: Point = [base[0] + tb * n[0], base[1] + tb * n[1]];
    lines.push({ x: r2(x), base: [r2(bottom[0]), r2(bottom[1])], top: [r2(top[0]), r2(top[1])], heightPx: r2(Math.max(0, height)) });
    rawLow.push(tbRaw);
    hMasque.push(det.masque);
    hGradient.push(det.gradient ?? det.t);
    hMiNiveau.push(det.miNiveau ?? det.t);
  }
  if (lines.length < 10) return null;

  // Dé-crénelage des repères : hauteurs lissées (médiane sur ± 2 px puis moyenne 1-2-1). La médiane garde les flancs et le
  // fond des creux (pas d'arrondi des V), la moyenne retire le grain d'un pixel. Le haut de chaque repère est replacé
  // sur la courbe lissée : les repères forment un contour net où les creux ressortent.
  const hs = lines.map((l) => l.heightPx);
  // Fenêtres en pixels de la photo (médiane ± 2 px, moyenne ± 1 px), quel que soit le pas entre repères.
  const mr = Math.round(2 / step);
  const smooth = (v: number[]) => {
    const med = mr ? v.map((_, i) => percentile(v.slice(Math.max(0, i - mr), i + mr + 1), 0.5)) : v.slice();
    return step <= 1.5 ? med.map((x, i) => (med[Math.max(0, i - 1)] + 2 * x + med[Math.min(med.length - 1, i + 1)]) / 4) : med;
  };
  const sm = smooth(hs);
  lines.forEach((l, i) => {
    const axis: Point = [req.origin[0] + l.x * u[0], req.origin[1] + l.x * u[1]];
    l.top = [r2(axis[0] + sm[i] * n[0]), r2(axis[1] + sm[i] * n[1])];
    l.heightPx = r2(sm[i]);
  });
  const useTo = Math.floor(lines.length * 0.92);
  // Hauteur nominale hors de la zone du cran (5 % après la butée : la retombée de l'épaulement est plus haute que la lame).
  const useFrom = Math.min(useTo - 1, Math.floor(lines.length * 0.05));
  const nominal = percentile(sm.slice(useFrom, useTo), 0.9);
  // Seuils rapportés à la hauteur réelle de la lame (du bas du découpage au haut), pas à la distance à l'axe X.
  const baseT = lines.slice(0, useTo).map((l) => {
    const axis: Point = [req.origin[0] + l.x * u[0], req.origin[1] + l.x * u[1]];
    return (l.base[0] - axis[0]) * n[0] + (l.base[1] - axis[1]) * n[1];
  });
  const bladeH = nominal - percentile(baseT, 0.5) > 5 ? nominal - percentile(baseT, 0.5) : nominal;
  const thr = Math.max(2, bladeH * 0.04);
  // Hauteur du profil lissé à une position X quelconque (interpolée entre deux repères).
  const heightAt = (x: number, prof: number[] = sm) => {
    let j = 0;
    while (j < lines.length - 2 && lines[j + 1].x < x) j++;
    const a = lines[j], b = lines[Math.min(lines.length - 1, j + 1)];
    const t = b.x !== a.x ? Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x))) : 0;
    return prof[j] + (prof[Math.min(prof.length - 1, j + 1)] - prof[j]) * t;
  };
  const mmX = req.mmPerPx && req.mmPerPx > 0 ? req.mmPerPx : null;
  const mmY = req.mmPerPxY && req.mmPerPxY > 0 ? req.mmPerPxY : mmX;

  // Second bord : profil du bas vu « de l'autre côté » (valeur = −t) ; un creux du bas y est un minimum, comme en haut.
  const lowSm = smooth(rawLow.map((t) => -t));
  // Profils des filtres, lissés comme le nuage, pour la moyenne globale des creux du bord des entailles.
  const xsLignes = lines.map((l) => l.x);
  const filtres: ProfilFiltre[] = [
    { nom: 'nuage', h: sm },
    { nom: 'noir-blanc', h: smooth(hMasque) },
    { nom: 'gradient', h: smooth(hGradient) },
    { nom: 'mi-niveau', h: smooth(hMiNiveau) },
  ];
  // Moyenne point par point des filtres : profil du moteur géométrique et de la fraise commune.
  const moyenneFiltres = xsLignes.map((_, i) => filtres.reduce((s, f) => s + f.h[i], 0) / filtres.length);
  let fraise: AjustementGlobal | null = null;
  let grille: GrilleCreux | null = null;
  /**
   * Creux d'un bord. prof : profil lissé du bord (valeur croissante vers l'extérieur du bord) ; sign : +1 pour le bord
   * des entailles (t = valeur), −1 pour le bord opposé (t = −valeur). oppT : position le long de Y de la dent la plus
   * haute du bord opposé (double profil) — la profondeur est alors mesurée du fond du creux jusqu'à elle.
   */
  const build = (prof: number[], sign: 1 | -1, profil: 'haut' | 'bas', oppT: number | null): Creux[] => {
    const nom = percentile(prof.slice(useFrom, useTo), 0.9);
    const trouves = findCreux(prof, useTo, nom, thr, step, bladeH, req.creuxSensitivity ?? 1);
    // Bord des entailles : une seule fraise pour tous les creux (forme, pente, largeur communes), puis grille régulière
    // des centres. Leurs centres entrent dans la moyenne globale de chaque creux avec un poids fort.
    let communs: AjustementGlobal | null = null, grilleBord: GrilleCreux | null = null;
    if (prof === sm && trouves.length >= 2) {
      communs = ajustementGlobal(xsLignes, moyenneFiltres, trouves.map((c) => [c.start, c.end] as [number, number]), nom);
      if (communs) grilleBord = grilleCreux(communs.creux.map((c) => c.x));
      fraise = communs;
      grille = grilleBord;
    }
    return trouves.map((c, k) => {
    const line = lines[c.bottom];
    // Lot 10 : bornes au sous-pixel (passage du profil au niveau des trois quarts de la proéminence, interpolé).
    const level = prof[c.bottom] + 0.75 * c.prom;
    const cross = (a: number, b: number) => {
      const va = prof[a], vb = prof[b];
      return vb !== va ? Math.max(0, Math.min(1, (level - va) / (vb - va))) : 0.5;
    };
    const xs = c.start > 0 ? lines[c.start].x - cross(c.start, c.start - 1) * step : lines[c.start].x;
    const xe = c.end < sm.length - 1 ? lines[c.end].x + cross(c.end, c.end + 1) * step : lines[c.end].x;
    const width = Math.max(step, xe - xs);
    // Lot 9 : fond du creux au sous-pixel (sommet de la parabole par les trois hauteurs autour du minimum).
    const i = c.bottom;
    let xb = line.x, hb = prof[i];
    if (i > 0 && i < sm.length - 1) {
      const a = prof[i - 1], b = prof[i], d = prof[i + 1], den = a - 2 * b + d;
      if (den > 1e-9) {
        const off = Math.max(-0.5, Math.min(0.5, (0.5 * (a - d)) / den));
        xb = line.x + off * step;
        hb = Math.min(b, b - 0.25 * (a - d) * off);
      }
    }
    // Bord des entailles : centre et fond repris par la moyenne globale des filtres (nuage, noir et blanc, gradient,
    // mi-niveau ; ajustement en V et minimum sur chacun). Le second bord (double profil) garde le nuage seul.
    const extra: EstimationCreux[] = [];
    if (communs) extra.push({ filtre: 'moyenne', methode: 'fraise-commune', x: communs.creux[k].x, poids: 4 * Math.max(0.1, communs.ressemblance) });
    const horsGrille = !!grilleBord?.horsGrille[k];
    if (grilleBord && !horsGrille) extra.push({ filtre: 'moyenne', methode: 'grille', x: grilleBord.positions[k], poids: 2 });
    const fusion = prof === sm ? fusionnerCreux(xsLignes, filtres, c.start, c.end, nom, extra) : null;
    if (fusion) {
      xb = Math.max(xs, Math.min(xe, fusion.x));
      hb = fusion.h;
    }
    const depth = fusion ? Math.max(0, nom - hb) : Math.max(c.depth, nom - hb);
    const half = (a: number, b: number) => Math.max(1e-6, Math.abs(b - a));
    const features = creuxFeatures(
      { depth, width, prom: c.prom, leftSlope: (level - hb) / half(xs, xb), rightSlope: (level - hb) / half(xb, xe), x: xb },
      bladeH,
      L,
    );
    const rule = creuxRule(features);
    const p = req.creuxScorer?.(features) ?? null;
    const score = Math.round((p === null ? rule : 0.5 * rule + 0.5 * p) * 1000) / 1000;
    // Lot 11 : position du fond affinée par le perceptron « reperes/position » (dans les bornes du creux).
    const shift = req.positionShift?.(features) ?? null;
    if (shift) {
      xb = Math.max(xs, Math.min(xe, xb + shift * width));
      hb = heightAt(xb, prof);
    }
    // Pied sur la droite du dos (outil 6) à l'aplomb du fond, sinon pied du repère dense le plus proche.
    const near = lines.reduce((best, l) => (Math.abs(l.x - xb) < Math.abs(best.x - xb) ? l : best), lines[0]);
    const nearT = (near.base[0] - req.origin[0]) * n[0] + (near.base[1] - req.origin[1]) * n[1];
    // Double profil : pied sur la dent la plus haute du bord opposé ; sinon droite du dos (outil 6) ou repère le plus proche.
    const footT = oppT !== null ? oppT : req.dosT !== null && req.dosT !== undefined ? req.dosT : nearT;
    const tb = sign * hb;
    const pied: Point = [r2(req.origin[0] + xb * u[0] + footT * n[0]), r2(req.origin[1] + xb * u[1] + footT * n[1])];
    const hauteurDos = Math.max(0, Math.abs(tb - footT));
    const bottomPt: Point = [r2(req.origin[0] + xb * u[0] + tb * n[0]), r2(req.origin[1] + xb * u[1] + tb * n[1])];
    return {
      index: k + 1,
      profil,
      xStartPx: r2(xs),
      xBottomPx: r2(xb),
      xEndPx: r2(xe),
      bottom: bottomPt,
      depthPx: r2(depth),
      widthPx: r2(width),
      areaPx2: r2(c.area),
      features,
      score,
      pied,
      hauteurDosPx: r2(hauteurDos),
      hauteurDosMm: mmY ? r3(hauteurDos * mmY) : null,
      ...(fusion ? { fusion } : {}),
      ...(horsGrille ? { horsGrille } : {}),
      calib: { footT: r2(footT), shift: r3(shift ?? 0), slopeL: r3((level - hb) / half(xs, xb)), slopeR: r3((level - hb) / half(xb, xe)) },
      xMm: mmX ? r3(xb * mmX) : null,
      depthMm: mmY ? r3(depth * mmY) : null,
      widthMm: mmX ? r3(width * mmX) : null,
    };
  });
  };
  // Bord des entailles toujours ; second bord à dent reconnu si au moins 2 creux validés y apparaissent.
  const lowCands = build(lowSm, -1, 'bas', null).filter((c) => (c.score ?? 1) >= 0.25);
  // Outil « double profil » : même détection qu'en haut, appliquée au bas → caractéristiques, règle, perceptron.
  const topCands = build(sm, 1, 'haut', null).filter((c) => (c.score ?? 1) >= 0.25);
  // Un vrai second bord à dent a des creux comparables à ceux du haut : en bas, seuls comptent les creux d'au moins
  // 60 % de la profondeur médiane du haut (et 8 % de la hauteur de lame). Les petites marches du dos plat (épaulement,
  // rainure, crénelage d'une petite photo) ne font plus un faux double profil.
  const medTop = topCands.length ? percentile(topCands.map((c) => c.depthPx), 0.5) : 0;
  const minLow = Math.max(0.08 * bladeH, 0.6 * medTop, thr);
  const lowStrong = lowCands.filter((c) => c.depthPx >= minLow);
  const dFeat = doubleFeatures(topCands, lowStrong, bladeH, L);
  const dRule = doubleRule(dFeat);
  const dP = req.doubleScorer?.(dFeat) ?? null;
  const doubleProba = Math.round((dP === null ? dRule : 0.5 * dRule + 0.5 * dP) * 1000) / 1000;
  // Il faut aussi des creux en haut : des creux seulement en bas = clé retournée (dents en bas), pas un double profil.
  // Géométrie : un vrai double profil a deux bords aussi rugueux l'un que l'autre ; si le haut est nettement plus
  // rugueux que le bas (dos droit, même adouci par un agrandissement de la photo), ce n'est pas un double profil.
  const rugHaut = rugosite(sm), rugBas = rugosite(lowSm.map((v) => -v));
  const basDroit = Number.isFinite(rugHaut) && Number.isFinite(rugBas) && rugHaut + 0.25 >= 2 * (rugBas + 0.25);
  const doubleProfil = !basDroit && doubleProba >= 0.5 && topCands.length >= 2 && lowStrong.length >= 2 && lowStrong.length >= 0.5 * topCands.length;
  // Nombre de profils : 1 (haut seulement) ou 2 (haut et bas). Les repères sont calculés uniquement d'après lui.
  const nbProfils: 1 | 2 = doubleProfil ? 2 : 1;
  const profils: Array<'haut' | 'bas'> = nbProfils === 2 ? ['haut', 'bas'] : ['haut'];
  if (nbProfils === 2) {
    // 2 profils : le pied de chaque repère suit le contour du bas (bord à dent 2), sans rappel sur la droite du dos.
    lines.forEach((l, i) => {
      const t = -lowSm[i];
      l.base = [r2(req.origin[0] + l.x * u[0] + t * n[0]), r2(req.origin[1] + l.x * u[1] + t * n[1])];
    });
  }
  // Dent la plus haute de chaque bord (le plus à l'extérieur) : référence de profondeur du bord opposé.
  const topMaxT = Math.max(...sm.slice(0, useTo));
  const lowMinT = -Math.max(...lowSm.slice(0, useTo));
  // Creux cherchés seulement sur les profils retenus : 1 profil → haut (pied sur le dos) ; 2 → haut et bas (bord opposé).
  const candidates: Creux[] = profils.flatMap((p) => (nbProfils === 1 ? build(sm, 1, 'haut', null) : p === 'haut' ? build(sm, 1, 'haut', lowMinT) : build(lowSm, -1, 'bas', topMaxT)));
  // Lot 10 : contrôle « creux ou pas » ; les candidats écartés sont rendus à part et renumérotés.
  // Seuil 0,25 (rapport des scans : 24 questionnaires sur 41 avec des creux manqués, 2 seulement avec un creux en trop).
  const creux = candidates.filter((c) => (c.score ?? 1) >= 0.25).map((c, k) => ({ ...c, index: k + 1 }));
  const ecartes = candidates.filter((c) => (c.score ?? 1) < 0.25);

  // Dix sous-outils des deux bords : lignes « dent la plus haute » et « côté plat » (ou « bord à dent 2 »), protégées
  // d'un point isolé (halo au-dessus d'une dent, ombre sous la lame).
  const tBase = lines.map((l) => {
    const axis: Point = [req.origin[0] + l.x * u[0], req.origin[1] + l.x * u[1]];
    return (l.base[0] - axis[0]) * n[0] + (l.base[1] - axis[1]) * n[1];
  });
  const niveaux = niveauxBords(sm, tBase, { bladeH, dosT: nbProfils === 1 ? (req.dosT ?? null) : null, double: nbProfils === 2, hautGabarit: nbProfils === 1 ? (req.hautGabaritT ?? null) : null }) ?? undefined;
  // Outil « dents » : sommet et hauteur de chaque dent, sur le bord du haut et, à double profil, sur le bord du bas.
  let dents: Dent[] = [];
  if (niveaux) {
    const at = (x: number, t: number): Point => [req.origin[0] + x * u[0] + t * n[0], req.origin[1] + x * u[1] + t * n[1]];
    const xs = lines.map((l) => l.x);
    // Fonds des creux validés de chaque bord → indice du repère le plus proche.
    const fonds = (bord: 'haut' | 'bas') =>
      creux.filter((c) => (c.profil ?? 'haut') === bord).map((c) => {
        let k = 0;
        for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - c.xBottomPx) < Math.abs(xs[k] - c.xBottomPx)) k = i;
        return k;
      });
    const tol = Math.max(0.5, 0.01 * bladeH);
    dents = dentsDuBord('haut', sommetsDents(sm, useFrom, useTo, fonds('haut'), tol), xs, (i) => sm[i], niveaux.bas, at, { x: mmX, y: mmY });
    if (nbProfils === 2) dents = [...dents, ...dentsDuBord('bas', sommetsDents(lowSm, useFrom, useTo, fonds('bas'), tol), xs, (i) => -lowSm[i], niveaux.haut, at, { x: mmX, y: mmY })];
  }

  const unit: 'mm' | 'px' = mmX ? 'mm' : 'px';
  const kx = mmX ?? 1, ky = mmY ?? 1;
  // Double profil : profondeur = fond du creux → dent la plus haute du bord opposé ; sinon profondeur de coupe.
  const depths = creux.map((c) => (doubleProfil ? (c.hauteurDosPx ?? c.depthPx) : c.depthPx) * ky);
  const mean = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);
  const dMean = mean(depths);
  const std = depths.length ? Math.sqrt(mean(depths.map((d) => (d - dMean) ** 2))) : 0;
  const spacings = creux.slice(1).map((c, k) => (c.xBottomPx - creux[k].xBottomPx) * kx);
  const removed = creux.reduce((s, c) => s + c.areaPx2, 0);
  const bladeArea = nominal * (lines[useTo - 1]?.x ?? L);
  const round = unit === 'mm' ? r3 : r2;
  const stats: DenseStats = {
    count: creux.length,
    unit,
    nominal: round(nominal * ky),
    meanHeight: round(mean(sm.slice(0, useTo)) * ky),
    depthMean: round(dMean),
    depthMedian: round(percentile(depths, 0.5)),
    depthMin: round(depths.length ? Math.min(...depths) : 0),
    depthMax: round(depths.length ? Math.max(...depths) : 0),
    depthStd: round(std),
    widthMean: round(mean(creux.map((c) => c.widthPx * kx))),
    spacingMean: round(mean(spacings)),
    removedArea: round(removed * kx * ky),
    removedPercent: bladeArea > 0 ? Math.round((removed / bladeArea) * 1000) / 10 : 0,
  };
  const u1 = unit === 'mm' ? ' mm' : ' px';
  const bords: [string, string] = ['Côté haut lame', 'Côté bas lame'];
  const nHaut = creux.filter((c) => c.profil !== 'bas').length;
  const message = doubleProfil
    ? `2 profils (clé à double profil) : ${nHaut} creux côté haut lame, ${creux.length - nHaut} côté bas lame ; profondeur de chaque creux ` +
      `mesurée jusqu'au côté opposé de la lame, moyenne ${stats.depthMean}${unit === 'mm' ? ' mm' : ' px'}.`
    : creux.length
    ? `1 profil (haut) : ${lines.length} repères du côté bas lame au contour, du cran de butée à la pointe ; ${creux.length} creux, profondeur moyenne ${stats.depthMean}${u1} ` +
      `(min ${stats.depthMin}, max ${stats.depthMax}, écart-type ${stats.depthStd}), espacement moyen ${stats.spacingMean}${u1}.`
    : `1 profil (haut) : ${lines.length} repères du cran de butée à la pointe ; aucun creux détecté (lame non taillée, ou contour des entailles non visible).`;
  const fr = fraise as AjustementGlobal | null;
  const fraiseSansCreux = fr ? { forme: fr.forme, pente: fr.pente, largeurFond: fr.largeurFond, erreur: fr.erreur, ressemblance: fr.ressemblance, essais: fr.essais } : null;
  return { fraise: fraiseSansCreux, grille: grille as GrilleCreux | null, stepPx: step, lines, creux, ecartes, niveaux, dents, bladeHPx: r2(bladeH), doubleProfil, nbProfils, profils, bords, doubleFeatures: dFeat, doubleProba, doubleSource: dP === null ? 'regle' : 'perceptron', stats, message };
}

/**
 * Bord d'un repère (haut ou bas) par fusion de trois méthodes, chacune ayant ses défauts :
 * 1. découpage : bord de la clé dans le masque (robuste, mais quantifié à la taille de travail) ;
 * 2. gradient : transition la plus forte autour de ce bord, sur la photo (précis, mais attiré par un reflet) ;
 * 3. mi-niveau : passage au gris moyen entre le métal (côté clé) et le fond (côté extérieur) — insensible au flou.
 * La médiane des trois est gardée ; une méthode trop loin du bord de départ (> 3 px de travail) est écartée.
 * side = +1 : haut (extérieur vers +n) ; side = −1 : bas (extérieur vers −n).
 */
export function fuseEdge(gray: Gray, axis: Point, n: Point, tEdge: number, scale: number, side: 1 | -1): number {
  const at = (t: number): Point => [axis[0] + t * n[0], axis[1] + t * n[1]];
  const tol = 3 / scale + 2;
  const tOf = (q: Point) => (q[0] - axis[0]) * n[0] + (q[1] - axis[1]) * n[1];
  const tGrad = tOf(refineEdge(gray, at(tEdge), side * n[0], side * n[1], 2 / scale + 1, 3 / scale + 2));
  const tMid = midLevelCrossing(gray, axis, n, tEdge, scale, side);
  const cands = [tEdge, tGrad, tMid].filter((t): t is number => t !== null && Number.isFinite(t) && Math.abs(t - tEdge) <= tol);
  cands.sort((x, y) => x - y);
  return cands.length === 3 ? cands[1] : cands.length === 2 ? (cands[0] + cands[1]) / 2 : tEdge;
}

/** Même fusion que fuseEdge, avec la mesure de chaque filtre : masque (noir et blanc), gradient, mi-niveau. */
export function fuseEdgeDetail(gray: Gray, axis: Point, n: Point, tEdge: number, scale: number, side: 1 | -1): { t: number; masque: number; gradient: number | null; miNiveau: number | null } {
  const at = (t: number): Point => [axis[0] + t * n[0], axis[1] + t * n[1]];
  const tol = 3 / scale + 2;
  const tOf = (q: Point) => (q[0] - axis[0]) * n[0] + (q[1] - axis[1]) * n[1];
  const g = tOf(refineEdge(gray, at(tEdge), side * n[0], side * n[1], 2 / scale + 1, 3 / scale + 2));
  const m = midLevelCrossing(gray, axis, n, tEdge, scale, side);
  const ok = (t: number | null) => (t !== null && Number.isFinite(t) && Math.abs(t - tEdge) <= tol ? t : null);
  const gradient = ok(g), miNiveau = ok(m);
  const cands = [tEdge, gradient, miNiveau].filter((t): t is number => t !== null).sort((x, y) => x - y);
  const t = cands.length === 3 ? cands[1] : cands.length === 2 ? (cands[0] + cands[1]) / 2 : tEdge;
  return { t, masque: tEdge, gradient, miNiveau };
}

/** Gris bilinéaire (bords tronqués). */
function grayAt(g: Gray, x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= g.width || y0 + 1 >= g.height) return NaN;
  const fx = x - x0, fy = y - y0, i = y0 * g.width + x0, d = g.data;
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + g.width] * (1 - fx) + d[i + g.width + 1] * fx) * fy;
}

/**
 * Passage au mi-niveau métal / fond (interpolé), en partant de l'extérieur (fond) vers la clé ; null si le contraste
 * est trop faible. side = +1 : l'extérieur est vers +n (haut) ; −1 : vers −n (bas).
 */
function midLevelCrossing(gray: Gray, axis: Point, n: Point, tEdge: number, scale: number, side: 1 | -1 = 1): number | null {
  const v = (t: number) => grayAt(gray, axis[0] + t * n[0], axis[1] + t * n[1]);
  const off = Math.max(3, 2 / scale);
  const reach = 3 / scale + 3;
  const bgV = [0, 1, 2].map((k) => v(tEdge + side * (off + k))).filter(Number.isFinite).sort((a, b) => a - b);
  const mtV = [1, 2, 3].map((k) => v(tEdge - side * (reach + k))).filter(Number.isFinite).sort((a, b) => a - b);
  if (bgV.length < 2 || mtV.length < 2) return null;
  const bg = bgV[bgV.length >> 1], metal = mtV[mtV.length >> 1];
  if (Math.abs(bg - metal) < 20) return null;
  const mid = (bg + metal) / 2;
  const isMetal = (x: number) => (bg > metal ? x < mid : x > mid);
  let prevT = tEdge + side * off, prevV = v(prevT);
  for (let k = 1; k <= Math.ceil((off + reach) / 0.25); k++) {
    const t = tEdge + side * off - side * 0.25 * k;
    const cur = v(t);
    if (!Number.isFinite(cur)) return null;
    if (isMetal(cur)) {
      const f = prevV === cur ? 0 : (prevV - mid) / (prevV - cur);
      return prevT + f * (t - prevT);
    }
    prevT = t;
    prevV = cur;
  }
  return null;
}

/**
 * Creux par proéminence topographique (et non par simple seuil) : un minimum local du profil lissé est un creux si
 * - il est sous la hauteur nominale − seuil ;
 * - sa proéminence (remontée minimale de part et d'autre avant de trouver plus bas) dépasse max(seuil, 6 % de la
 *   hauteur nominale) — le grain et les petites bosses ne comptent pas (moins de faux creux) ;
 * - il est fermé des deux côtés (l'épaulement et le biseau de la pointe, qui ne remontent pas, sont écartés).
 * Deux coupes qui se touchent sans palier entre elles restent deux creux (la bosse entre elles est proéminente).
 * Deux minima à moins de 30 % de la hauteur de lame l'un de l'autre sont fusionnés (le plus bas reste), sauf si une
 * vraie dent les sépare (bosse d'au moins deux fois la proéminence minimale) : deux coupes serrées restent deux creux.
 * Bornes : là où le profil remonte aux trois quarts de la proéminence.
 */
export function findCreux(sm: number[], useTo: number, nominal: number, thr: number, step: number, bladeH = nominal, sensitivity = 1) {
  // Sensibilité apprise (questionnaire des scans) : > 1 = seuil plus haut (moins de faux creux), < 1 = plus de creux.
  // Borne basse 0,3 (rapport des scans : creux manqués bien plus souvent qu'en trop).
  // 5 % de la hauteur de lame (6 % avant : de petites dents entre deux coupes peu profondes étaient fusionnées).
  const minProm = Math.max(thr, 0.05 * bladeH) * Math.max(0.3, Math.min(2, sensitivity));
  const cands: Array<{ i: number; prom: number }> = [];
  for (let i = 1; i < useTo - 1; i++) {
    const v = sm[i];
    if (v >= nominal - thr) continue;
    if (!(v <= sm[i - 1] && v <= sm[i + 1])) continue;
    // Plateau : seul le premier point du fond plat est candidat.
    if (v === sm[i - 1]) continue;
    let lp = v, l = i - 1;
    for (; l >= 0 && sm[l] >= v; l--) lp = Math.max(lp, sm[l]);
    let rp = v, r = i + 1;
    for (; r < useTo && sm[r] >= v; r++) rp = Math.max(rp, sm[r]);
    // Ouvert (n'atteint pas un point plus bas ni le bout avec une remontée) : la remontée de ce côté compte telle quelle.
    const prom = Math.min(lp, rp) - v;
    // Côté ouvert (jusqu'au bout du profil sans point plus bas) : creux seulement si le profil y REMONTE vraiment.
    // Le biseau de la pointe (qui descend sans remonter) est écarté ; un dernier creux avant la pointe, dont la dent
    // suivante est plus basse que l'épaulement de la tête, est gardé (avant : comparé à la hauteur nominale, faussée
    // par l'épaulement → derniers creux perdus).
    if (r >= useTo && rp - v < minProm) continue; // biseau de la pointe : ne remonte pas
    if (l < 0 && lp - v < minProm) continue; // épaulement : ne remonte pas
    if (prom >= minProm) cands.push({ i, prom });
  }
  // Fusion des minima trop proches (le plus bas gagne).
  // L'écart minimal entre deux creux suit aussi la sensibilité apprise : des creux manqués (fusionnés car trop proches)
  // rapprochent l'écart autorisé.
  const minSep = Math.max(3, (0.3 * bladeH * Math.max(0.3, Math.min(1.5, sensitivity))) / step);
  const kept: Array<{ i: number; prom: number }> = [];
  // Dent entre deux minima : remontée du profil entre eux, au-dessus du plus haut des deux.
  const dent = (a: number, b: number) => {
    let m = -Infinity;
    for (let k = a; k <= b; k++) m = Math.max(m, sm[k]);
    return m - Math.max(sm[a], sm[b]);
  };
  for (const c of cands) {
    const prev = kept[kept.length - 1];
    // Rapport des scans (cleservia, 30 nov.) : des creux voisins séparés par une dent étaient fusionnés (2 trouvés pour
    // 4 réels, un « creux » de 5,7 mm de large) ; la fusion ne vaut que pour deux minima d'une même coupe.
    if (prev && c.i - prev.i < minSep && dent(prev.i, c.i) < 2 * minProm) {
      if (sm[c.i] < sm[prev.i]) kept[kept.length - 1] = c;
    } else kept.push(c);
  }
  return kept.map(({ i, prom }) => {
    // Centre du fond plat éventuel.
    let j = i;
    while (j + 1 < useTo && sm[j + 1] <= sm[i] + 0.25) j++;
    const bottom = Math.round((i + j) / 2);
    const level = sm[i] + 0.75 * prom;
    let start = i, end = j;
    while (start > 0 && sm[start - 1] < level) start--;
    while (end < useTo - 1 && sm[end + 1] < level) end++;
    let area = 0;
    for (let k = start; k <= end; k++) area += Math.max(0, nominal - sm[k]) * step;
    return { bottom, start, end, depth: nominal - sm[i], prom, area };
  });
}

