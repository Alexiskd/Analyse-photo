/**
 * Modèle de lecture de référence et de reconnaissance d'ébauche (base cleservia, sans API).
 *
 * Chaque clé enregistrée avec sa référence donne un échantillon :
 * - signature de forme (blank-signature.ts : proportions, contour de tête, biseau de pointe, rainures), indépendante
 *   des entailles : elle reconnaît l'ébauche d'une clé taillée comme d'une ébauche ;
 * - proportions mesurées sur la photo : largeur plat → dent / longueur butée → pointe (sans unité, l'app reste en px) ;
 * - profil de l'ébauche : hauteur du bord des dents de la butée à la pointe, 32 points, divisée par la hauteur
 *   nominale (comparé seulement entre ébauches : sur une clé taillée, il porte la taille) ;
 * - dimensions en mm (longueur butée → pointe, largeur plat → dent) quand une échelle est connue ;
 * - nombre de creux : chaque référence a un nombre de creux précis (positions de taille), comparé au nombre de creux
 *   détectés sur une clé taillée (une ébauche n'a pas de creux : critère ignoré).
 *
 * Distance à une référence = moyenne pondérée des distances par critère (chacune ramenée à ≈ 1 pour un écart
 * « typique »), meilleure distance sur les échantillons de la référence. Les poids sont APPRIS : quand une clé est
 * enregistrée sous une référence alors qu'une autre ressortait mieux, les critères qui départagent bien prennent du
 * poids (perceptron de classement, marge 0,1).
 *
 * Lecture de référence : un texte saisi ou lu (OCR) est ramené à la référence connue la plus proche, en tolérant les
 * confusions de lecture (O/0, I/1, S/5, B/8, Z/2, G/6) et une faute de frappe par tranche de 5 caractères.
 */
import { BlankSignature, signatureDistance } from './blank-signature';

export const REF_FEATURES = ['signature', 'proportions', 'profil', 'dimensions', 'creux'] as const;
export const REF_PRIOR = [1, 1, 0.6, 1, 1];
/** Écart ramené à 1 pour chaque critère : 0,15 de signature, 5 % de proportions, 0,05 de profil, 3 % de dimensions, 1 creux. */
const SCALES = [0.15, 0.05, 0.05, 0.03, 1];
const MAX_D = 5;
const LEARN_RATE = 0.1;
const MARGIN = 0.1;
export const PROFILE_POINTS = 32;

export type KeyKind = 'taillee' | 'ebauche';

export interface RefSample {
  reference: string;
  signature: BlankSignature | null;
  ratio: number | null;
  profil: number[] | null;
  cleType: KeyKind | null;
  longueurMm: number | null;
  largeurMm: number | null;
  /** Nombre de creux de la référence (fiche references_cles). */
  creux: number | null;
}

export interface RefQuery {
  signature: BlankSignature | null;
  ratio: number | null;
  profil: number[] | null;
  cleType: KeyKind | null;
  /** Dimensions mesurées en mm (si une échelle est connue). */
  longueurMm: number | null;
  largeurMm: number | null;
  /** Creux détectés sur la clé scannée (comparés seulement pour une clé taillée). */
  creux: number | null;
}

export interface RefInfo {
  reference: string;
  libelle: string;
  marque: string | null;
  longueurMm: number | null;
  largeurMm: number | null;
  /** Nombre précis de creux de la référence. */
  creux: number | null;
  echantillons: number;
}

export interface RefMatch extends RefInfo {
  distance: number;
  /** Ressemblance 0 → 100 %. */
  score: number;
  /** Distance par critère (null si non comparable). */
  criteres: Record<(typeof REF_FEATURES)[number], number | null>;
  /** Référence lue dans le texte donné (OCR ou saisie). */
  lue: boolean;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Clé de base d'une référence : majuscules, sans espaces ni séparateurs. */
export const refKey = (s: string) => s.toUpperCase().replace(/[\s\-_./]+/g, '');

/** Forme « lecture » : confusions OCR ramenées au même caractère. */
const ocrKey = (s: string) => refKey(s).replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/G/g, '6');

export function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * Lecture de référence : référence connue correspondant au texte (exacte, aux confusions OCR près, ou à une faute
 * par 5 caractères près), en cherchant aussi chaque mot du texte. null si rien d'assez proche.
 */
export function readReference(text: string, known: string[]): { reference: string; exact: boolean; ecart: number } | null {
  const words = [text, ...text.split(/[\s,;:]+/)].map((w) => w.trim()).filter((w) => refKey(w).length >= 2);
  let best: { reference: string; exact: boolean; ecart: number } | null = null;
  for (const w of words) {
    const k = refKey(w), o = ocrKey(w);
    for (const ref of known) {
      if (refKey(ref) === k) return { reference: ref, exact: true, ecart: 0 };
      const d = ocrKey(ref) === o ? 0.5 : levenshtein(ocrKey(ref), o);
      const tol = Math.max(1, Math.floor(refKey(ref).length / 5));
      if (d <= tol && (!best || d < best.ecart)) best = { reference: ref, exact: false, ecart: d };
    }
  }
  return best;
}

/** Profil ré-échantillonné sur 32 points (valeurs finies, bornées à [0, 2]). */
export function normalizeProfile(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  const f = v.filter(finite).map((x) => Math.max(0, Math.min(2, x)));
  if (f.length < 4) return null;
  return Array.from({ length: PROFILE_POINTS }, (_, i) => {
    const x = (i * (f.length - 1)) / (PROFILE_POINTS - 1);
    const a = Math.floor(x), b = Math.min(f.length - 1, a + 1);
    return r4(f[a] + (f[b] - f[a]) * (x - a));
  });
}

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1e-6, Math.abs(b));

/** Distance par critère entre une clé et un échantillon (null quand le critère n'est pas comparable). */
export function criteriaDistances(q: RefQuery, s: RefSample): Array<number | null> {
  const clip = (d: number, i: number) => r4(Math.min(MAX_D, d / SCALES[i]));
  const sig = q.signature && s.signature ? signatureDistance(q.signature, s.signature) : NaN;
  const prop = finite(q.ratio) && finite(s.ratio) && s.ratio > 0 ? rel(q.ratio, s.ratio) : NaN;
  let prof = NaN;
  if (q.profil && s.profil && q.profil.length === s.profil.length && q.cleType === 'ebauche' && s.cleType === 'ebauche') {
    prof = Math.sqrt(q.profil.reduce((a, v, i) => a + (v - s.profil![i]) ** 2, 0) / q.profil.length);
  }
  const dims: number[] = [];
  if (finite(q.longueurMm) && finite(s.longueurMm) && s.longueurMm > 0) dims.push(rel(q.longueurMm, s.longueurMm));
  if (finite(q.largeurMm) && finite(s.largeurMm) && s.largeurMm > 0) dims.push(rel(q.largeurMm, s.largeurMm));
  const dim = dims.length ? dims.reduce((a, b) => a + b, 0) / dims.length : NaN;
  const creux = q.cleType === 'taillee' && finite(q.creux) && finite(s.creux) ? Math.abs(q.creux - s.creux) : NaN;
  return [sig, prop, prof, dim, creux].map((d, i) => (Number.isFinite(d) ? clip(d, i) : null));
}

/** Distance combinée : moyenne des critères disponibles, pondérée par les poids appris. */
export function combine(d: Array<number | null>, w: number[]): number {
  let s = 0, ws = 0;
  d.forEach((x, i) => {
    if (x === null) return;
    s += w[i] * x;
    ws += w[i];
  });
  return ws > 0 ? s / ws : Infinity;
}

/** Ressemblance 0 → 100 % (distance 0 → 100 %, 0,5 → 72 %, 1 → 51 %). */
export const refScore = (d: number) => (Number.isFinite(d) ? Math.round(100 * Math.exp(-d / 1.5)) : 0);

/** Classement des références (meilleur échantillon de chacune) ; une référence lue dans `texte` est favorisée. */
export function rankReferences(q: RefQuery, samples: RefSample[], refs: RefInfo[], w: number[], texte?: string | null): RefMatch[] {
  const byRef = new Map<string, { d: number; crit: Array<number | null> }>();
  for (const s of samples) {
    const crit = criteriaDistances(q, s);
    const d = combine(crit, w);
    const cur = byRef.get(s.reference);
    if (!cur || d < cur.d) byRef.set(s.reference, { d, crit });
  }
  const lue = texte ? readReference(texte, refs.map((r) => r.libelle))?.reference ?? null : null;
  const out: RefMatch[] = [];
  for (const r of refs) {
    const m = byRef.get(r.reference);
    const isRead = !!lue && refKey(lue) === r.reference;
    if (!m && !isRead) continue;
    let d = m ? m.d : 1;
    if (isRead) d *= 0.5;
    if (!Number.isFinite(d)) continue;
    const crit = m?.crit ?? REF_FEATURES.map(() => null);
    out.push({
      ...r,
      distance: r4(d),
      score: refScore(d),
      criteres: Object.fromEntries(REF_FEATURES.map((k, i) => [k, crit[i]])) as RefMatch['criteres'],
      lue: isRead,
    });
  }
  return out.sort((a, b) => a.distance - b.distance);
}

/**
 * Apprentissage des poids (perceptron de classement) : la clé appartient à `trueRef`. Si une autre référence a une
 * distance qui ne dépasse pas celle de la bonne de la marge, chaque poids descend le gradient de
 * (D_bonne − D_meilleure_fausse) sur les critères comparables des deux côtés. Renvoie les nouveaux poids, ou null.
 */
export function learnWeights(q: RefQuery, samples: RefSample[], trueRef: string, w: number[]): number[] | null {
  const best = new Map<string, { d: number; crit: Array<number | null> }>();
  for (const s of samples) {
    const crit = criteriaDistances(q, s);
    const d = combine(crit, w);
    const cur = best.get(s.reference);
    if (!cur || d < cur.d) best.set(s.reference, { d, crit });
  }
  const good = best.get(trueRef);
  if (!good || !Number.isFinite(good.d)) return null;
  let wrong: { d: number; crit: Array<number | null> } | null = null;
  for (const [ref, m] of best) if (ref !== trueRef && Number.isFinite(m.d) && (!wrong || m.d < wrong.d)) wrong = m;
  if (!wrong || good.d + MARGIN < wrong.d) return null;
  let changed = false;
  const next = w.map((wk, k) => {
    const a = good.crit[k], b = wrong!.crit[k];
    if (a === null || b === null) return wk;
    changed = true;
    return Math.round(Math.max(0.1, Math.min(10, wk - LEARN_RATE * (a - b))) * 1000) / 1000;
  });
  return changed ? next : null;
}
