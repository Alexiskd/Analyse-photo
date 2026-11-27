/**
 * Sous-outils de calibrage de la PROFONDEUR RÉELLE des creux (distance du fond de chaque creux au bas de la clé, en mm).
 *
 * Chacun des 13 outils a 10 sous-outils : 10 mesures (normalisées ≈ 0 → 1) de ce qui peut fausser la profondeur à
 * son étape (taille et bruit de la photo, détourage, inclinaison, cran, pointe, axe, référence, échelle, profil, creux,
 * repères, type, qualité). Chaque outil a un perceptron « profondeur/<outil> » (régression) qui donne, à partir de ses
 * 10 mesures, un terme de correction (log du facteur) ; la profondeur réelle estimée est :
 *     profondeur réelle = hauteur du fond au-dessus du dos (mm) × exp(Σ des 13 termes)
 * Tous les termes valent 0 tant que les perceptrons n'ont rien appris (profondeur inchangée). Ils apprennent des
 * profondeurs réelles saisies dans le questionnaire (une valeur par creux, mesurée au pied à coulisse ou sur la fiche).
 * Les outils 10 (creux) et 11 (repères) ont des mesures propres à CHAQUE creux, les autres à la photo.
 */
import type { Point } from '../analysis.types';
import type { Gray } from './vision';

export const PROFONDEUR_OUTILS = [
  'envoi', 'detourage', 'orientation', 'butee', 'pointe', 'axe', 'reference', 'echelle', 'profil', 'creux', 'reperes', 'type', 'qualite',
] as const;
export type OutilProfondeur = (typeof PROFONDEUR_OUTILS)[number];

/** Les 10 sous-outils (mesures) de chaque outil. */
export const SOUS_OUTILS: Record<OutilProfondeur, string[]> = {
  envoi: ['largeur', 'hauteur', 'mégapixels', 'format', 'luminosité', 'contraste', 'saturation', 'dominante rouge/bleu', 'bruit', 'version de la photo'],
  detourage: ['surface de la clé', 'objets détourés', 'ombre présente', 'ombre ÷ clé', 'compacité', 'contraste du bord', 'objets retirés', 'durée gomme', 'durée ombre', 'part du cadre'],
  orientation: ['correction d’angle', 'résidu du dos', 'part du dos gardée', 'miroir', 'retournée', '|angle| affiché', 'correction apprise', 'sin angle', 'cos angle', 'portion ajustée'],
  butee: ['score du cran', 'confiance', 'épaulement net', 'montée', 'tenue', 'raideur', 'débord sous la lame', 'position du cran', 'crans comptés', 'dents comptées'],
  pointe: ['effilement', 'largeur du bout', 'symétrie', 'longueur effilée', 'netteté du bord', 'correction', 'longueur ÷ diagonale', '|symétrie|', 'déplacement (px ÷ 10)', 'bout pointu'],
  axe: ['résidu du dos', 'dos − tête', 'correction d’angle', 'ombre', 'part du dos gardée', 'largeur ÷ longueur', 'bas de la tête ÷ largeur', 'dos ÷ largeur', 'décalage appris ÷ largeur', 'hauteur ÷ longueur'],
  reference: ['référence reconnue', 'score', 'longueur de référence', 'largeur de référence', 'signature disponible', 'proportions', 'cran disponible', 'bout disponible', 'facteur de la référence', 'écart au facteur 1'],
  echelle: ['mm/px X × 20', 'mm/px Y × 20', 'rapport Y ÷ X', 'écart X/Y (%) ÷ 10', 'cotes cohérentes', 'facteur total', 'longueur mesurée ÷ 2000', 'largeur mesurée ÷ 500', 'échelle en mm', 'une seule cote'],
  profil: ['repères ÷ longueur', 'hauteur nominale ÷ longueur', 'hauteur moyenne ÷ nominale', 'surface retirée', 'dos utilisé', 'pas', 'repères manquants', 'durée (ms ÷ 100)', 'creux écartés ÷ 10', 'hauteur de lame ÷ nominale'],
  creux: ['profondeur', 'largeur', 'proéminence', 'symétrie', 'position', 'pente', 'score', 'profondeur ÷ nominale', 'largeur ÷ nominale', 'rang ÷ nombre'],
  reperes: ['hauteur au-dessus du dos ÷ lame', 'pied ÷ lame', 'décalage appris', 'écart au voisin ÷ longueur', 'rang ÷ 10', 'premier creux', 'dernier creux', 'netteté au fond', 'pente gauche', 'pente droite'],
  type: ['creux validés', 'score des creux', 'profondeur max', 'écart-type des profondeurs', 'surface retirée', 'dents (outil à cran)', 'creux (outil à cran)', 'score du cran', 'probabilité taillée', 'décidé par le perceptron'],
  qualite: ['netteté (log)', 'reflets', 'zones sombres', 'bougé (anisotropie)', 'luminosité', 'contraste', 'bruit', 'netteté au bord de la clé', 'netteté au fond des creux', 'part saturée'],
};

const r3 = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0);
const clip = (v: number, lo = -5, hi = 5) => r3(Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : 0)));
const pad = (v: number[], n = 10) => [...v.map((x) => clip(x)), ...new Array(Math.max(0, n - v.length)).fill(0)].slice(0, n);

/** Mesures rapides de l'image (couleur, bruit, contraste) : un pixel sur 16. */
export function imageStats(rgb: Uint8Array, width: number, height: number) {
  let n = 0, sl = 0, sl2 = 0, ss = 0, srb = 0, sat = 0;
  const step = 16;
  for (let i = 0; i < width * height; i += step) {
    const r = rgb[3 * i], g = rgb[3 * i + 1], b = rgb[3 * i + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    sl += l;
    sl2 += l * l;
    ss += mx > 0 ? (mx - mn) / mx : 0;
    srb += r - b;
    if (mx >= 250) sat++;
    n++;
  }
  const mean = sl / n;
  return { luminance: mean / 255, contraste: Math.sqrt(Math.max(0, sl2 / n - mean * mean)) / 128, saturation: ss / n, dominante: srb / n / 255, satures: sat / n };
}

/** Bruit (médiane du |laplacien| sur un pixel sur 4) et anisotropie des gradients (flou de bougé). */
export function grayStats(g: Gray) {
  const { data, width: w, height: h } = g;
  const laps: number[] = [];
  let gx2 = 0, gy2 = 0;
  for (let y = 2; y < h - 2; y += 4) {
    for (let x = 2; x < w - 2; x += 4) {
      const i = y * w + x;
      laps.push(Math.abs(data[i - 1] + data[i + 1] + data[i - w] + data[i + w] - 4 * data[i]));
      const dx = data[i + 1] - data[i - 1], dy = data[i + w] - data[i - w];
      gx2 += dx * dx;
      gy2 += dy * dy;
    }
  }
  laps.sort((a, b) => a - b);
  return { bruit: (laps[Math.floor(laps.length / 2)] ?? 0) / 50, anisotropie: Math.max(gx2, gy2) / Math.max(1, Math.min(gx2, gy2)) };
}

/** Gradient de gris (0 → 1) au point p le long de la direction d (± 1,5 px). */
export function gradientAt(g: Gray, p: Point, d: Point): number {
  const at = (x: number, y: number) => {
    const xi = Math.max(0, Math.min(g.width - 1, Math.round(x))), yi = Math.max(0, Math.min(g.height - 1, Math.round(y)));
    return g.data[yi * g.width + xi];
  };
  return Math.abs(at(p[0] + 1.5 * d[0], p[1] + 1.5 * d[1]) - at(p[0] - 1.5 * d[0], p[1] - 1.5 * d[1])) / 255;
}

export interface ProfondeurContexte {
  width: number;
  height: number;
  version: number;
  image: ReturnType<typeof imageStats>;
  gris: ReturnType<typeof grayStats>;
  stats: { sharp: number; glare: number; dark: number };
  detourage: { surfaceCle: number; composantes: number; ombre: boolean; ombreSurface: number; compacite: number; contrasteBord: number; objetsRetires: number; msGomme: number; msOmbre: number; cadre: number };
  orientation: { correctionDeg: number; residuPx: number; partGardee: number; miroir: boolean; retournee: boolean; angle: number; correctionRad: number; portion: number } | null;
  butee: { score: number; confiance: number; epaulement: boolean; marche: number[] | null; crans: number; dents: number } | null;
  pointe: { bout: number[] | null; longueurDiag: number; deplacementPx: number } | null;
  axe: { dos: number[]; tete: number; dosOffset: number; appris: number; W: number; yMax: number; L: number } | null;
  reference: { reconnue: boolean; score: number; aLongueur: boolean; aLargeur: boolean; signature: boolean; ratio: number; cran: boolean; bout: boolean; facteur: number } | null;
  echelle: { mmPerPx: number; mmPerPxY: number; ecartPct: number | null; coherente: boolean; facteur: number; longueurPx: number; largeurPx: number } | null;
  profil: { lignes: number; L: number; nominal: number; meanHeight: number; removedPercent: number; dosUtilise: boolean; step: number; ms: number; ecartes: number; bladeH: number };
  type: { signature: number[]; proba: number; perceptron: boolean } | null;
  qualite: { bord: number; fond: number };
}

/** Mesures des 11 outils « photo » (tous sauf creux et repères). */
export function photoMesures(c: ProfondeurContexte): Record<Exclude<OutilProfondeur, 'creux' | 'reperes'>, number[]> {
  const d = c.detourage, o = c.orientation, b = c.butee, p = c.pointe, a = c.axe, rf = c.reference, e = c.echelle, pr = c.profil, t = c.type;
  const bout = p?.bout ?? [];
  return {
    envoi: pad([c.width / 2000, c.height / 2000, (c.width * c.height) / 4e6, c.height ? c.width / c.height / 2 : 0, c.image.luminance, c.image.contraste, c.image.saturation, c.image.dominante, c.gris.bruit, Math.min(1, (c.version - 1) / 5)]),
    detourage: pad([d.surfaceCle, d.composantes / 10, d.ombre ? 1 : 0, d.ombreSurface, d.compacite, d.contrasteBord, d.objetsRetires / 10, d.msGomme / 2000, d.msOmbre / 500, d.cadre]),
    orientation: pad(o ? [o.correctionDeg / 10, o.residuPx / 5, o.partGardee, o.miroir ? 1 : 0, o.retournee ? 1 : 0, Math.abs(o.angle) / Math.PI, o.correctionRad * 10, Math.sin(o.angle), Math.cos(o.angle), o.portion] : []),
    butee: pad(b ? [b.score, b.confiance, b.epaulement ? 1 : 0, b.marche?.[0] ?? 0, b.marche?.[1] ?? 0, b.marche?.[3] ?? 0, b.marche?.[4] ?? 0, b.marche?.[5] ?? 0, b.crans / 5, b.dents / 10] : []),
    pointe: pad(p ? [bout[0] ?? 0, bout[1] ?? 0, bout[2] ?? 0, bout[3] ?? 0, bout[4] ?? 0, (bout[5] ?? 0) * 100, p.longueurDiag, Math.abs(bout[2] ?? 0), p.deplacementPx / 10, (bout[1] ?? 1) < 0.3 ? 1 : 0] : []),
    axe: pad(a ? [...a.dos.slice(0, 6), a.W ? a.tete / a.W : 0, a.W ? a.dosOffset / a.W : 0, a.W ? a.appris / a.W : 0, a.L ? a.yMax / a.L : 0] : []),
    reference: pad(rf ? [rf.reconnue ? 1 : 0, rf.score / 100, rf.aLongueur ? 1 : 0, rf.aLargeur ? 1 : 0, rf.signature ? 1 : 0, rf.ratio * 4, rf.cran ? 1 : 0, rf.bout ? 1 : 0, rf.facteur, Math.abs(rf.facteur - 1) * 10] : []),
    echelle: pad(e ? [e.mmPerPx * 20, e.mmPerPxY * 20, e.mmPerPx > 0 ? e.mmPerPxY / e.mmPerPx : 1, (e.ecartPct ?? 0) / 10, e.coherente ? 1 : 0, e.facteur, e.longueurPx / 2000, e.largeurPx / 500, 1, e.ecartPct === null ? 1 : 0] : []),
    profil: pad([pr.L ? pr.lignes / pr.L : 0, pr.L ? pr.nominal / pr.L : 0, pr.nominal ? pr.meanHeight / pr.nominal : 0, pr.removedPercent / 100, pr.dosUtilise ? 1 : 0, pr.step, pr.L ? Math.max(0, 1 - (pr.lignes * pr.step) / pr.L) : 0, pr.ms / 100, pr.ecartes / 10, pr.nominal ? pr.bladeH / pr.nominal : 0]),
    type: pad(t ? [...t.signature.slice(0, 8), t.proba, t.perceptron ? 1 : 0] : []),
    qualite: pad([Math.log10(1 + Math.max(0, c.stats.sharp)) / 4, c.stats.glare / 100, c.stats.dark / 100, Math.min(5, c.gris.anisotropie) / 5, c.image.luminance, c.image.contraste, c.gris.bruit, c.qualite.bord, c.qualite.fond, c.image.satures]),
  };
}

export interface CreuxMesure {
  features: number[];
  score: number;
  xb: number;
  depthPx: number;
  widthPx: number;
  hauteurDosPx: number;
  footT: number;
  shift: number;
  slopeL: number;
  slopeR: number;
  fondNettete: number;
}

/** Mesures propres à chaque creux : outil 10 (creux) et outil 11 (repères). */
export function creuxMesures(list: CreuxMesure[], nominal: number, bladeH: number, L: number): Array<{ creux: number[]; reperes: number[] }> {
  const N = nominal > 0 ? nominal : 1, H = bladeH > 0 ? bladeH : N;
  return list.map((c, i) => {
    const prev = list[i - 1], next = list[i + 1];
    const gap = Math.min(prev ? c.xb - prev.xb : Infinity, next ? next.xb - c.xb : Infinity);
    return {
      creux: pad([...c.features.slice(0, 6), c.score, c.depthPx / N, c.widthPx / N, list.length ? (i + 1) / list.length : 0]),
      reperes: pad([c.hauteurDosPx / H, c.footT / H, c.shift, Number.isFinite(gap) && L ? gap / L : 0, (i + 1) / 10, i === 0 ? 1 : 0, i === list.length - 1 ? 1 : 0, c.fondNettete, c.slopeL / 5, c.slopeR / 5]),
    };
  });
}
