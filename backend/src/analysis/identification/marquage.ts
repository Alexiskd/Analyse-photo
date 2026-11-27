/**
 * Outil « marquage » : reconnaît le nom de la marque et la référence gravés sur la clé. Les mots lus par l'OCR local
 * (ocr.ts) sont comparés au petit JSON des marques et références (marques-references.ts), puis ajustés : confusions
 * typiques de la gravure sur métal (O/0, I/1/L, S/5, B/8, Z/2, G/6), mots coupés en deux (MUL T LOCK), une lettre de
 * trop ou de moins. Partie pure, testable sans OCR.
 */
import { EQUIVALENCES, Equivalence, MARQUES, Marque } from './marques-references';
import { CATALOGUE_EBAUCHES } from '../references/ebauches-catalogue';
import { classify, normalize } from './ocr-text';
import type { Essai } from './service-externe';

export interface MotLu {
  text: string;
  /** Confiance de l'OCR (0 → 100). */
  confidence: number;
}

export interface MarquageResult {
  /** Marque de la serrure (clé d'origine) ou fabricant de l'ébauche, la plus probable. */
  marque: { nom: string; type: Marque['type']; lu: string; score: number } | null;
  /** Fabricant de l'ébauche (copie) s'il est lu ou déduit de la forme de la référence. */
  fabricant: string | null;
  /** Référence gravée, ajustée sur les données connues. */
  reference: { texte: string; lu: string; score: number; source: 'equivalence' | 'catalogue' | 'motif' } | null;
  /** Marque de serrure d'après l'équivalence de la référence. */
  serrure: string | null;
  /** Références équivalentes chez les autres fabricants. */
  equivalents: Equivalence['refs'] | null;
  /** Textes lus par l'OCR (normalisés). */
  lus: string[];
  /** Confiance globale 0 → 1. */
  confiance: number;
  message: string;
  /** Source qui a reconnu la marque et la référence : Google Cloud Vision, Claude, ou l'outil de l'app. */
  moteur?: Essai['source'];
  /** contour : reconnue par la forme de l'ébauche ; texte : lue sur le marquage gravé (dernier recours de l'outil de l'app). */
  methode?: 'contour' | 'texte';
  /** Essais faits dans l'ordre (Google, Claude, outil de l'app) et ce que chacun a donné. */
  essais?: Essai[];
  /** Un service externe n'a pas pu servir (limite du mois, clé refusée, panne) : raison lisible. */
  avertissement?: string;
  /** Lien direct de la console (Google Cloud ou Claude) qui règle l'avertissement. */
  lien?: string;
  /** Une limite mensuelle est atteinte : la source suivante a pris le relais. */
  limiteAtteinte?: boolean;
}

/** Distance d'édition (Levenshtein). */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

/** Mot de marque : chiffres lus à la place de lettres ramenés aux lettres (0→O, 1→I, 5→S, 8→B, 2→Z, 6→G). */
const asLetters = (s: string) => s.replace(/-/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/5/g, 'S').replace(/8/g, 'B').replace(/2/g, 'Z').replace(/6/g, 'G');
/** Forme d'une référence insensible aux confusions lettre / chiffre (O0, IL1, S5, B8, Z2, G6), sans tiret. */
export const shape = (s: string) =>
  normalize(s).replace(/-/g, '').replace(/[O0Q]/g, '0').replace(/[IL1]/g, '1').replace(/[S5]/g, '5').replace(/[B8]/g, '8').replace(/[Z2]/g, '2').replace(/[G6]/g, '6');

interface RefConnue {
  texte: string;
  fabricant: string | null;
  eq: Equivalence | null;
}
const REFS: RefConnue[] = [
  ...EQUIVALENCES.flatMap((eq) => Object.entries(eq.refs).flatMap(([fab, list]) => (list ?? []).map((texte) => ({ texte, fabricant: fab, eq })))),
  ...CATALOGUE_EBAUCHES.map((texte) => ({ texte, fabricant: null, eq: null })),
];
const REF_BY_SHAPE = new Map<string, RefConnue[]>();
for (const r of REFS) {
  const k = shape(r.texte);
  REF_BY_SHAPE.set(k, [...(REF_BY_SHAPE.get(k) ?? []), r]);
}

/** Fabricant d'ébauche déduit de la forme de la référence (JMA : « XX-00D », avec tiret). */
export function fabricantParForme(ref: string): string | null {
  return /^[A-Z]{2,4}-\d{1,3}[A-Z]{0,2}$/.test(normalize(ref)) ? 'JMA' : null;
}

interface Candidat {
  text: string;
  confidence: number;
  /** Nombre de mots collés (1 = mot lu tel quel). */
  parts: number;
}

/**
 * Candidats de texte : chaque mot, plus deux et trois mots voisins collés (marque coupée par l'OCR). Seuls des morceaux
 * d'au moins 3 caractères sont collés : les miettes de 2 lettres lues sur le métal (« AA », « SA », « NN »…) formaient
 * de fausses marques (« AA » + « SA » → ASSA) et de fausses références (rapport des scans).
 */
function candidats(mots: MotLu[]): Candidat[] {
  const m = mots.map((w) => ({ text: normalize(w.text), confidence: w.confidence, parts: 1 })).filter((w) => w.text.replace(/-/g, '').length >= 2);
  const out: Candidat[] = [...m];
  const big = m.filter((w) => w.text.replace(/-/g, '').length >= 3);
  for (let i = 0; i < big.length; i++) {
    if (i + 1 < big.length) out.push({ text: big[i].text + big[i + 1].text, confidence: Math.min(big[i].confidence, big[i + 1].confidence), parts: 2 });
    if (i + 2 < big.length) out.push({ text: big[i].text + big[i + 1].text + big[i + 2].text, confidence: Math.min(big[i].confidence, big[i + 1].confidence, big[i + 2].confidence), parts: 3 });
  }
  return out;
}

/**
 * Meilleure marque pour un texte : exacte, ou à 1-2 lettres près pour les noms d'au moins 5 lettres (une lettre
 * remplacée pour un nom de 4 lettres lu nettement, ex. « GITY » → CITY). Les noms de 2
 * lettres ne sont jamais reconnus seuls, ceux de 3 lettres seulement avec une lecture sûre (≥ 75 %).
 */
function marquePour(c: Candidat): { m: Marque; score: number } | null {
  const t = asLetters(c.text);
  let best: { m: Marque; score: number } | null = null;
  for (const m of MARQUES) {
    for (const name of [m.nom, ...(m.alias ?? [])]) {
      if (name.length < 3) continue;
      let score = 0;
      if (t === name) score = name.length === 3 && c.confidence < 75 ? 0 : 1;
      else if ((name.length >= 5 && t.length >= 4 && c.confidence >= 55) || (name.length === 4 && t.length === 4 && c.parts === 1 && c.confidence >= 70)) {
        const d = distance(t, name);
        const max = name.length >= 7 ? 2 : 1;
        if (d <= max) score = 1 - d / Math.max(t.length, name.length);
      }
      if (score >= 0.75 && (!best || score > best.score)) best = { m, score };
    }
  }
  return best;
}

/**
 * Meilleure référence connue pour un texte (forme exacte, sinon une confusion près). Le texte lu doit avoir au moins
 * 3 caractères, dont une lettre et un chiffre ; l'ajustement à un caractère près demande un seul mot d'au moins
 * 5 caractères lu à 65 % ou plus.
 */
function referencePour(c: Candidat): { r: RefConnue; score: number } | null {
  const text = c.text;
  const compact = normalize(text).replace(/-/g, '');
  if (compact.length < 3 || !/[A-Z]/.test(compact) || !/\d/.test(compact)) return null;
  const k = shape(text);
  const exact = REF_BY_SHAPE.get(k);
  if (exact) return { r: exact.find((x) => x.eq) ?? exact[0], score: compact === normalize(exact[0].texte).replace(/-/g, '') ? 1 : 0.9 };
  if (k.length < 5 || c.parts > 1 || c.confidence < 65) return null;
  let best: { r: RefConnue; score: number } | null = null;
  for (const [s, list] of REF_BY_SHAPE) {
    if (Math.abs(s.length - k.length) > 1) continue;
    if (distance(s, k) === 1) {
      const score = 0.75;
      if (!best) best = { r: list.find((x) => x.eq) ?? list[0], score };
    }
  }
  return best;
}

/** Compare les mots lus aux données connues et retient la marque et la référence les plus probables. */
export function reconnaitreMarquage(mots: MotLu[]): MarquageResult {
  const cands = candidats(mots);
  const lus = [...new Set(mots.map((w) => normalize(w.text)).filter((t) => t.length >= 2))];
  // Marques : meilleure serrure et meilleur fabricant d'ébauche (score × confiance OCR).
  let serrureLue: { nom: string; type: Marque['type']; lu: string; score: number } | null = null;
  let fabLu: { nom: string; type: Marque['type']; lu: string; score: number } | null = null;
  for (const c of cands) {
    const b = marquePour(c);
    if (!b) continue;
    const s = Math.round(b.score * Math.max(0.4, c.confidence / 100) * 1000) / 1000;
    const v = { nom: b.m.nom, type: b.m.type, lu: c.text, score: s };
    if (b.m.type === 'serrure' && (!serrureLue || s > serrureLue.score)) serrureLue = v;
    if (b.m.type === 'ebauche' && (!fabLu || s > fabLu.score)) fabLu = v;
  }
  const marqueTexts = new Set([serrureLue?.lu, fabLu?.lu].filter(Boolean));
  // Références : connues d'abord (préférence au fabricant lu), sinon un motif lettres + chiffres.
  let ref: MarquageResult['reference'] = null;
  let refEq: Equivalence | null = null;
  let refFab: string | null = null;
  for (const c of cands) {
    if (marqueTexts.has(c.text)) continue;
    const r = referencePour(c);
    if (!r) continue;
    const bonus = fabLu && r.r.fabricant === fabLu.nom ? 0.05 : 0;
    const s = Math.round(Math.min(1, r.score * Math.max(0.4, c.confidence / 100) + bonus) * 1000) / 1000;
    if (!ref || s > ref.score) {
      ref = { texte: r.r.texte, lu: c.text, score: s, source: r.r.eq ? 'equivalence' : 'catalogue' };
      refEq = r.r.eq;
      refFab = r.r.fabricant;
    }
  }
  if (!ref) {
    // Référence inconnue gardée par son motif (lettres + chiffres) seulement si elle est lue nettement (≥ 70 %).
    const motif = mots.map((w) => ({ t: normalize(w.text), c: w.confidence })).filter((w) => !marqueTexts.has(w.t) && w.c >= 70 && classify(w.t) === 'reference').sort((a, b) => b.c - a.c)[0];
    if (motif) ref = { texte: motif.t, lu: motif.t, score: Math.round(0.5 * Math.max(0.4, motif.c / 100) * 1000) / 1000, source: 'motif' };
  }
  const fabricant = fabLu?.nom ?? refFab ?? (ref ? fabricantParForme(ref.texte) : null);
  const serrure = serrureLue?.nom ?? refEq?.serrure ?? null;
  const marque = serrureLue ?? fabLu ?? (serrure ? { nom: serrure, type: 'serrure' as const, lu: '', score: 0.5 } : fabricant ? { nom: fabricant, type: 'ebauche' as const, lu: '', score: 0.4 } : null);
  const confiance = Math.round(((marque?.score ?? 0) * 0.4 + (ref?.score ?? 0) * 0.6) * 100) / 100;
  const message = marque || ref
    ? `Marquage : ${marque ? marque.nom : 'marque inconnue'}${ref ? ` · ${ref.texte}` : ''}` +
      (ref && ref.lu !== normalize(ref.texte) ? ` (lu « ${ref.lu} », ajusté)` : '') +
      (serrure && marque?.nom !== serrure ? ` — serrure ${serrure}` : '') + '.'
    : lus.length
      ? `Marquage lu (${lus.slice(0, 4).join(' ')}) mais ni marque ni référence connue.`
      : 'Aucun marquage lisible sur la clé.';
  return { marque, fabricant, reference: ref, serrure, equivalents: refEq?.refs ?? null, lus, confiance, message };
}

/** Marque connue portant exactement ce nom (ou un de ses alias) ; null sinon. Sert aux sources qui nomment la marque. */
export function marqueConnue(text: string): Marque | null {
  const b = marquePour({ text: normalize(text), confidence: 100, parts: 1 });
  return b && b.score === 1 ? b.m : null;
}

/** Référence connue (équivalences ou catalogue) écrite ainsi, aux confusions lettre / chiffre près ; null sinon. */
export function referenceConnue(text: string): string | null {
  const r = referencePour({ text: normalize(text), confidence: 100, parts: 1 });
  return r && r.score >= 0.9 ? r.r.texte : null;
}

/**
 * Résultat à partir d'une marque et d'une référence déjà identifiées (par le contour : Google, Claude, base de l'app) :
 * mêmes champs que la lecture du marquage (fabricant, serrure, équivalences). Une marque ou une référence absente des
 * données connues est gardée telle qu'elle a été donnée.
 */
export function identifie(marque: string | null, reference: string | null, confiance: number, message: string, lus: string[] = []): MarquageResult {
  const r = reconnaitreMarquage([marque, reference].filter((t): t is string => !!t?.trim()).map((text) => ({ text, confidence: 100 })));
  const score = Math.round(Math.min(1, Math.max(0, confiance)) * 100) / 100;
  const ref = reference?.trim() ? (r.reference ?? { texte: reference.trim(), lu: reference.trim(), score, source: 'motif' as const }) : null;
  const m = marque?.trim() ? (r.marque && r.marque.lu ? r.marque : { nom: marque.trim().toUpperCase(), type: 'serrure' as const, lu: marque.trim(), score }) : ref ? r.marque : null;
  return { ...r, marque: m, reference: ref, fabricant: ref || m ? r.fabricant : null, lus, confiance: score, message };
}
