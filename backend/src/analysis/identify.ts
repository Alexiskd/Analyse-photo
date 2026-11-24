/**
 * Identification du nom de la clé (référence de l'ébauche) à partir du recto et du verso :
 * lecture du marquage gravé et de la marque par l'API Claude (vision), réponse structurée.
 */
import sharp from 'sharp';
import { claudeMessages } from './claude-client';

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

const MAX_EDGE = 1568;

const TOOL = {
  name: 'report_key',
  description: "Rapporte l'identification de la clé plate (ébauche).",
  input_schema: {
    type: 'object',
    properties: {
      name: { type: ['string', 'null'], description: "Référence d'ébauche la plus probable (telle que gravée ou équivalent catalogue)" },
      brand: { type: ['string', 'null'], description: 'Marque de la clé ou du cylindre' },
      texts: {
        type: 'array',
        description: 'Chaque texte gravé lu, tel quel, avec sa face et sa nature',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            face: { type: 'string', enum: ['recto', 'verso'] },
            kind: { type: 'string', enum: ['fabricant', 'reference', 'autre'], description: 'fabricant = marque ; reference = référence d’ébauche / profil ; autre = le reste' },
          },
          required: ['text', 'face', 'kind'],
        },
      },
      candidates: {
        type: 'array',
        maxItems: 5,
        items: {
          type: 'object',
          properties: { brand: { type: 'string' }, reference: { type: 'string' }, note: { type: 'string' } },
          required: ['brand', 'reference'],
        },
      },
      cut_sides: { type: ['string', 'null'], enum: ['un', 'deux', null] },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
      note: { type: 'string' },
    },
    required: ['name', 'texts', 'candidates', 'confidence'],
  },
};

const PROMPT = `Voici le recto puis le verso d'une même clé plate (type cylindre européen / Yale), posée à plat.
Lis tous les textes et logos gravés sur la tête et la lame de CHAQUE face, tels quels, et classe chacun :
« fabricant » (nom de marque ou de fabricant), « reference » (référence d'ébauche ou de profil, ex. TE5),
ou « autre » (« MADE IN … », numéros de série, etc.).
Déduis la référence d'ébauche la plus probable (le nom de la clé, souvent gravé sur la tête) et sa marque,
puis propose jusqu'à 5 ébauches candidates (marque + référence, y compris les équivalents Silca / JMA / Errebi
si tu les connais avec certitude). Indique si la clé est taillée sur un ou deux bords.
N'invente rien : si un texte est illisible, dis-le dans « note » et baisse « confidence ».
Appelle l'outil report_key.`;

async function toJpeg(buffer: Buffer): Promise<string> {
  const out = await sharp(buffer, { limitInputPixels: 120_000_000 })
    .rotate()
    .resize(MAX_EDGE, MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  return out.toString('base64');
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

export async function identifyKey(recto: Buffer, verso: Buffer): Promise<KeyIdentification> {
  const [a, b] = await Promise.all([toJpeg(recto), toJpeg(verso)]);
  const body = await claudeMessages({
    model: process.env.CLAUDE_MODEL ?? 'claude-opus-5-5',
    max_tokens: 1500,
    tools: [TOOL],
    tool_choice: { type: 'tool', name: TOOL.name },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Recto :' },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: a } },
          { type: 'text', text: 'Verso :' },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b } },
          { type: 'text', text: PROMPT },
        ],
      },
    ],
  });
  const call = body?.content?.find((c: { type: string; name?: string }) => c.type === 'tool_use' && c.name === TOOL.name);
  return parseIdentification(call?.input);
}
