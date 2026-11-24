/**
 * Identification du nom de la clé (référence de l'ébauche) à partir du recto et du verso :
 * lecture du marquage gravé et de la marque par l'API Claude (vision), réponse structurée.
 */
import sharp from 'sharp';
import { claudeMessages } from './claude-client';

export interface KeyIdentification {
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
      stamped_text: { type: 'array', items: { type: 'string' }, description: 'Textes gravés lus, tels quels' },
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
    required: ['name', 'stamped_text', 'candidates', 'confidence'],
  },
};

const PROMPT = `Voici le recto puis le verso d'une même clé plate (type cylindre européen / Yale), posée à plat.
Lis tous les textes et logos gravés sur la tête et la lame (référence, marque, « MADE IN … »).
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
  return {
    name: str(d.name) ?? candidates[0]?.reference ?? null,
    brand: str(d.brand) ?? candidates[0]?.brand ?? null,
    stampedText: (Array.isArray(d.stamped_text) ? d.stamped_text : []).map(str).filter((s): s is string => !!s).slice(0, 20),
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
