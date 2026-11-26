/**
 * Partie pure (testable) de la lecture OCR : géométrie des rotations, classement des textes
 * (fabricant / référence / autre) et remise dans l'ordre selon l'orientation de la clé.
 */
import { Point } from '../analysis.types';
import { KeyIdentification, KeyText } from './identify';

/** Fabricants de clés, cylindres et ébauches (forme normalisée : majuscules, sans accents ni espaces). */
const MANUFACTURERS = [
  'SILCA', 'JMA', 'ERREBI', 'KEYLINE', 'ILCO', 'TESA', 'YALE', 'ABUS', 'FICHET', 'VACHETTE', 'BRICARD', 'PICARD',
  'MULTLOCK', 'MULTILOCK', 'ISEO', 'CISA', 'KABA', 'FONTAINE', 'HERACLES', 'DENY', 'POLLUX', 'LAPERCHE', 'UNION',
  'ASSA', 'ASSAABLOY', 'EVVA', 'DOM', 'WINKHAUS', 'KESO', 'ZEISS', 'ZEISSIKON', 'IKON', 'HURET', 'THIRARD', 'METALUX',
  'STREMLER', 'BKS', 'CES', 'BURG', 'BURGWACHTER', 'MASTER', 'MASTERLOCK', 'LINCE', 'AZBE', 'EZCURRA', 'UCEM', 'MCM',
  'TOKOZ', 'TRI', 'TRIMARK', 'LOCKWOOD', 'WHITCO', 'CHUBB', 'UNION', 'ERA', 'SCHLAGE', 'KWIKSET', 'MEDECO', 'CORBIN',
  'SARGENT', 'BEST', 'GEGE', 'IKON', 'BASI', 'AGB', 'VIRO', 'FAB', 'GIUSSANI', 'MOTTURA', 'PREFER', 'ROSSI', 'SATURN',
];
const OTHER_WORDS = new Set([
  'MADE', 'IN', 'SPAIN', 'ITALY', 'CHINA', 'GERMANY', 'FRANCE', 'TAIWAN', 'USA', 'UK', 'ENGLAND', 'JAPAN', 'KOREA',
  'TURKEY', 'INDIA', 'CZECH', 'DO', 'NOT', 'DUPLICATE', 'COPY', 'PAT', 'PATENT', 'PATENTED', 'REG', 'TM', 'NR', 'NO',
]);

export const normalize = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9-]/g, '');

/** Nature d'un texte gravé : fabricant connu, référence (lettres + chiffres) ou autre. */
export function classify(text: string): KeyText['kind'] {
  const n = normalize(text);
  const compact = n.replace(/-/g, '');
  if (!compact) return 'autre';
  if (OTHER_WORDS.has(compact)) return 'autre';
  if (MANUFACTURERS.includes(compact)) return 'fabricant';
  // Référence d'ébauche / de profil : lettres puis chiffres (TE5, YA4R, AB15R, UL050, TE-5D…).
  if (/^[A-Z]{1,5}-?\d{1,4}[A-Z]{0,3}$/.test(n) || /^\d{1,3}[A-Z]{1,4}\d{0,3}$/.test(compact)) return 'reference';
  return 'autre';
}

/** Taille du cadre après rotation de θ degrés (comme sharp.rotate, toile agrandie). */
export function rotatedSize(w: number, h: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  return [Math.round(w * c + h * s), Math.round(w * s + h * c)];
}

/**
 * Point d'une image tournée de θ° (sens horaire, y vers le bas) → point de l'image d'origine (w × h).
 * Rotation autour des centres : x' = x cosθ − y sinθ, y' = x sinθ + y cosθ.
 */
export function unrotate(p: Point, w: number, h: number, deg: number): Point {
  const [rw, rh] = rotatedSize(w, h, deg);
  const a = (deg * Math.PI) / 180;
  const x = p[0] - rw / 2;
  const y = p[1] - rh / 2;
  return [x * Math.cos(a) + y * Math.sin(a) + w / 2, -x * Math.sin(a) + y * Math.cos(a) + h / 2];
}

/** Angle (degrés, sens horaire) qui ramène l'axe X de la clé (u) à l'horizontale vers la droite. */
export const levelAngle = (u: Point) => -(Math.atan2(u[1], u[0]) * 180) / Math.PI;

export interface OcrWord {
  text: string;
  confidence: number;
  face: 'recto' | 'verso';
  /** Centre du mot dans le repère de la clé (px) : X le long de la lame, Y vers les entailles. */
  x: number;
  y: number;
}

/**
 * Fusionne les mots lus sous plusieurs orientations (meilleure confiance par texte et par face),
 * les remet dans l'ordre de la clé (face, puis X de la tête vers la pointe, puis Y) et les classe.
 */
export function assembleIdentification(words: OcrWord[], minConfidence = 55): KeyIdentification {
  const best = new Map<string, OcrWord>();
  for (const w of words) {
    const n = normalize(w.text);
    if (n.replace(/-/g, '').length < 2 || w.confidence < minConfidence) continue;
    // Bruit typique de l'OCR sur le métal : suites d'un même caractère, tirets isolés.
    if (/^(.)\1+$/.test(n) || /^-|-$/.test(n)) continue;
    const key = `${w.face}|${n}`;
    const prev = best.get(key);
    if (!prev || w.confidence > prev.confidence) best.set(key, { ...w, text: n });
  }
  const sorted = [...best.values()].sort((a, b) => (a.face === b.face ? a.x - b.x || a.y - b.y : a.face === 'recto' ? -1 : 1));
  const texts: KeyText[] = sorted.map((w) => ({ text: w.text, face: w.face, kind: classify(w.text) }));
  const uniq = (v: string[]) => [...new Set(v)];
  const conf = sorted.length ? sorted.reduce((s, w) => s + w.confidence, 0) / sorted.length / 100 : 0;
  const references = uniq(texts.filter((t) => t.kind === 'reference').map((t) => t.text));
  const fabricants = uniq(texts.filter((t) => t.kind === 'fabricant').map((t) => t.text));
  return {
    texts,
    fabricants,
    references,
    name: references[0] ?? null,
    brand: fabricants[0] ?? null,
    stampedText: uniq(texts.map((t) => t.text)),
    candidates: [],
    cutSides: null,
    confidence: Math.round(conf * 100) / 100,
    note: sorted.length
      ? 'Lecture OCR locale (pixels), textes remis dans l’ordre de la clé.'
      : 'Aucun texte lisible par l’OCR : saisissez la référence gravée.',
  };
}
