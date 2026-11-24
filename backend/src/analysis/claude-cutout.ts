/**
 * Détourage par l'API Claude à partir d'un tableau « équivalent numpy » en JSON (JavaScript pur).
 *
 * 1. La photo est réduite (côté long ≤ 64 px par défaut, 96 au plus) et écrite comme un tableau numpy
 *    `uint8` de forme [hauteur, largeur, 3] : `{ shape, dtype, data }`, `data` = listes imbriquées
 *    (comme `ndarray.tolist()`). Les 3 millions de pixels de la photo d'origine ne tiendraient pas
 *    dans une requête : quelques milliers suffisent à situer la clé.
 * 2. Claude renvoie le masque (forme [hauteur, largeur], 1 = clé, 0 = fond et ombre) par un outil JSON.
 * 3. Le masque est agrandi à la taille de travail ; l'intérieur est gardé tel quel et la bordure
 *    (une cellule de grille de part et d'autre) est affinée au pixel par la gomme de fond locale.
 */
import { BadGatewayException } from '@nestjs/common';
import sharp from 'sharp';
import { claudeMessages } from './claude-client';
import { resizeArea } from './vision';

/** Tableau équivalent numpy (`np.array(data, dtype=dtype)` redonne le même tableau). */
export interface NdArray {
  shape: number[];
  dtype: 'uint8';
  data: unknown;
}

export const DEFAULT_GRID = 64;
export const MAX_GRID = 96;

/** Photo RGB → tableau numpy [h, w, 3] réduit (moyenne par zone). */
export function toNdArray(rgb: Uint8Array, width: number, height: number, maxEdge = DEFAULT_GRID): NdArray {
  const edge = Math.max(8, Math.min(MAX_GRID, Math.round(maxEdge)));
  const s = Math.min(1, edge / Math.max(width, height));
  const chans = [0, 1, 2].map((c) => {
    const d = new Uint8Array(width * height);
    for (let i = 0; i < d.length; i++) d[i] = rgb[i * 3 + c];
    return resizeArea({ data: d, width, height }, s);
  });
  const { width: w, height: h } = chans[0];
  const data: number[][][] = [];
  for (let y = 0; y < h; y++) {
    const row: number[][] = [];
    for (let x = 0; x < w; x++) row.push([chans[0].data[y * w + x], chans[1].data[y * w + x], chans[2].data[y * w + x]]);
    data.push(row);
  }
  return { shape: [h, w, 3], dtype: 'uint8', data };
}

export const MASK_TOOL = {
  name: 'report_mask',
  description: 'Masque de la clé : tableau numpy de forme [hauteur, largeur], 1 = clé (métal), 0 = fond, ombre portée, reflets du papier.',
  input_schema: {
    type: 'object',
    properties: {
      mask: { type: 'array', items: { type: 'array', items: { type: 'integer', enum: [0, 1] } }, description: 'Lignes du masque, de haut en bas.' },
      note: { type: 'string', description: 'Remarque courte (orientation, doute).' },
    },
    required: ['mask'],
  },
};

export const cutoutPrompt = (a: NdArray) =>
  `Voici une photo de clé plate (type Yale / cylindre européen) posée sur un fond, sous forme de tableau numpy ` +
  `uint8 de forme ${JSON.stringify(a.shape)} (lignes de haut en bas, colonnes de gauche à droite, pixels [R, G, B]).\n` +
  `Détoure la clé : renvoie avec l'outil report_mask un masque de forme [${a.shape[0]}, ${a.shape[1]}] où 1 = pixel de la clé ` +
  `(métal, y compris tête, lame, entailles) et 0 = fond. L'ombre portée de la clé (plus sombre que le fond, même teinte) est du FOND (0). ` +
  `Une bande sombre au bord de la photo (table) est du fond. Exactement ${a.shape[0]} lignes de ${a.shape[1]} valeurs.\n\n` +
  JSON.stringify(a);

/** Masque renvoyé par Claude → Uint8Array [h × w], ou null si la forme est fausse. */
export function parseMask(input: unknown, h: number, w: number): Uint8Array | null {
  const rows = (input as { mask?: unknown })?.mask;
  if (!Array.isArray(rows) || rows.length !== h) return null;
  const out = new Uint8Array(h * w);
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    if (!Array.isArray(row) || row.length !== w) return null;
    for (let x = 0; x < w; x++) out[y * w + x] = Number(row[x]) >= 0.5 ? 1 : 0;
  }
  return out;
}

/** Masque [h, w] → tableau numpy (listes imbriquées). */
export const maskToNdArray = (m: Uint8Array, h: number, w: number): NdArray => ({
  shape: [h, w],
  dtype: 'uint8',
  data: Array.from({ length: h }, (_, y) => Array.from(m.subarray(y * w, (y + 1) * w))),
});

/**
 * Masque grossier (grille) + masque fin de la gomme locale (taille de travail) → masque final :
 * intérieur sûr (grille érodée d'une cellule) gardé, bordure (± une cellule) décidée par la gomme.
 */
export function refineMask(coarse: Uint8Array, gh: number, gw: number, fine: Uint8Array, w: number, h: number): Uint8Array {
  // Érodé / dilaté d'une cellule sur la grille.
  const er = new Uint8Array(gh * gw), di = new Uint8Array(gh * gw);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      let all = 1, any = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx;
        const v = yy < 0 || xx < 0 || yy >= gh || xx >= gw ? 0 : coarse[yy * gw + xx];
        all &= v;
        any |= v;
      }
      er[y * gw + x] = all;
      di[y * gw + x] = any;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = Math.min(gw - 1, Math.floor((x / w) * gw));
      const gy = Math.min(gh - 1, Math.floor((y / h) * gh));
      const g = gy * gw + gx;
      const i = y * w + x;
      out[i] = er[g] ? 1 : di[g] ? fine[i] : 0;
    }
  }
  return out;
}

/** Appel Claude : tableau numpy de la photo → masque numpy de la clé. */
export async function claudeMask(a: NdArray): Promise<{ mask: Uint8Array; note: string }> {
  const [h, w] = a.shape;
  const res = await claudeMessages(
    {
      model: process.env.CLAUDE_MODEL ?? 'claude-opus-5-5',
      max_tokens: 32000,
      tools: [MASK_TOOL],
      tool_choice: { type: 'tool', name: MASK_TOOL.name },
      messages: [{ role: 'user', content: cutoutPrompt(a) }],
    },
    240_000,
  );
  const use = (res?.content ?? []).find((c: { type: string }) => c.type === 'tool_use');
  const mask = parseMask(use?.input, h, w);
  if (!mask) throw new BadGatewayException(`Masque Claude invalide : forme attendue [${h}, ${w}].`);
  let n = 0;
  for (const v of mask) n += v;
  if (!n) throw new BadGatewayException('Claude n’a trouvé aucune clé sur la photo.');
  return { mask, note: String(use?.input?.note ?? '') };
}

/** Adresse du service Django (dossier django-cutout/) ; absent = calcul en JavaScript dans ce serveur. */
export const djangoUrl = () => process.env.DJANGO_CUTOUT_URL?.replace(/\/+$/, '') || null;

/**
 * Même détourage par le service Django (numpy) : la photo est envoyée en JPEG, le service la réduit en
 * tableau numpy, appelle Claude et renvoie le masque numpy { shape: [h, w], dtype, data }.
 */
export async function djangoMask(rgb: Uint8Array, width: number, height: number, grid = DEFAULT_GRID): Promise<{ mask: Uint8Array; gh: number; gw: number; note: string; input: number[] }> {
  const base = djangoUrl();
  if (!base) throw new BadGatewayException('DJANGO_CUTOUT_URL non défini.');
  const jpeg = await sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('grid', String(grid));
  let res: Response;
  try {
    res = await fetch(`${base}/api/cutout`, { method: 'POST', body: form, signal: AbortSignal.timeout(300_000) });
  } catch (e) {
    throw new BadGatewayException(`Service Django injoignable : ${(e as Error).message}`);
  }
  const body = (await res.json().catch(() => null)) as { message?: string; mask?: NdArray; note?: string; input?: { shape?: number[] } } | null;
  if (!res.ok) throw new BadGatewayException(`Service Django (${res.status}) : ${body?.message ?? 'erreur inconnue'}`);
  const [gh, gw] = body?.mask?.shape ?? [];
  const mask = gh && gw ? parseMask({ mask: body?.mask?.data }, gh, gw) : null;
  if (!mask) throw new BadGatewayException('Masque du service Django invalide.');
  return { mask, gh, gw, note: String(body?.note ?? ''), input: body?.input?.shape ?? [] };
}
