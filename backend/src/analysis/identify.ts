/**
 * Identification du nom de la clé (référence de l'ébauche) à partir du recto et du verso : types de la
 * réponse et mise en forme. La lecture du marquage gravé est faite en local (OCR, voir ocr.ts et ocr-text.ts).
 */

export type TextKind = 'fabricant' | 'reference' | 'autre';

export interface KeyText {
  text: string;
  face: 'recto' | 'verso';
  /** fabricant = nom de marque / fabricant ; reference = référence d'ébauche ou de profil ; autre = « MADE IN … », chiffres… */
  kind: TextKind;
}

export interface KeyIdentification {
  /** Textes lus sur l'ébauche, face par face, triés par nature. */
  texts: KeyText[];
  /** Noms de fabricants lus (sans doublon). */
  fabricants: string[];
  /** Références lues (sans doublon), la plus probable en premier. */
  references: string[];
  /** Nom retenu (référence d'ébauche la plus probable), ex. « TE5 ». */
  name: string | null;
  brand: string | null;
  /** Textes lus sur la clé (tête et lame), recto et verso. */
  stampedText: string[];
  /** Ébauches candidates, de la plus probable à la moins probable. */
  candidates: Array<{ brand: string; reference: string; note?: string }>;
  cutSides: 'un' | 'deux' | null;
  confidence: number;
  note: string;
}

export function parseIdentification(input: unknown): KeyIdentification {
  const d = (input ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);
  const candidates = (Array.isArray(d.candidates) ? d.candidates : [])
    .map((c) => c as Record<string, unknown>)
    .filter((c) => str(c.reference))
    .slice(0, 5)
    .map((c) => ({ brand: str(c.brand) ?? '', reference: str(c.reference)!, ...(str(c.note) ? { note: str(c.note)! } : {}) }));
  const conf = typeof d.confidence === 'number' && Number.isFinite(d.confidence) ? Math.min(1, Math.max(0, d.confidence)) : 0;
  const texts: KeyText[] = (Array.isArray(d.texts) ? d.texts : [])
    .map((t) => t as Record<string, unknown>)
    .filter((t) => str(t.text))
    .slice(0, 30)
    .map((t) => ({
      text: str(t.text)!,
      face: t.face === 'verso' ? 'verso' : 'recto',
      kind: t.kind === 'fabricant' || t.kind === 'reference' ? t.kind : 'autre',
    }));
  const uniq = (v: Array<string | null | undefined>) => [...new Set(v.filter((x): x is string => !!x))];
  const name = str(d.name) ?? candidates[0]?.reference ?? null;
  const brand = str(d.brand) ?? candidates[0]?.brand ?? null;
  return {
    texts,
    fabricants: uniq([...texts.filter((t) => t.kind === 'fabricant').map((t) => t.text), brand]),
    references: uniq([name, ...texts.filter((t) => t.kind === 'reference').map((t) => t.text), ...candidates.map((c) => c.reference)]),
    name,
    brand,
    stampedText: uniq(texts.map((t) => t.text)).slice(0, 20),
    candidates,
    cutSides: d.cut_sides === 'un' || d.cut_sides === 'deux' ? d.cut_sides : null,
    confidence: Math.round(conf * 100) / 100,
    note: str(d.note) ?? '',
  };
}
