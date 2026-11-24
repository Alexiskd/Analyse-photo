/** Requête et lecture de la réponse de l'API Claude pour les repères IA (sans dépendance Nest). */
import { AiFrame, AiMarkersResult, AiPoint, AiPointType, Point } from './analysis.types';

/** Côté le plus long envoyé à Claude (résolution native des modèles haute définition). */
export const AI_MAX_EDGE = 2576;
const MAX_MARKERS = 20;

export const PROMPT = (w: number, h: number) => `Cette photo (${w} × ${h} pixels) montre une clé plate (type Yale / cylindre européen) posée à plat, vue de face, avec éventuellement une pièce de 2 € comme référence.
Les entailles (creux en V ou à fond plat) sont découpées sur un bord de la lame.
Toutes les coordonnées sont en pixels de CETTE image (origine en haut à gauche, x vers la droite, y vers le bas).

1. "reference_line" : deux points ("start" côté épaulement/tête, "end" côté pointe) posés sur le bord rectiligne NON taillé de la lame, c'est-à-dire le bord opposé aux entailles. Pour une clé réversible taillée des deux côtés, prends l'axe central de la lame.
2. "cuts" : pour chaque entaille, de l'épaulement vers la pointe, le point "bottom" le plus profond du fond de l'entaille, exactement sur le contour du métal.

3. "holes" : chaque alvéole (creux rond fraisé sur la face de la lame, clé à alvéoles / à pompe) et chaque point de perçage (trou percé), avec son "type" ("alveole" ou "percage") et son "center" (centre du creux ou du trou).

Une entaille = un seul point. Ne compte pas les sommets (dents) entre les entailles, ni les rainures longitudinales du profil sur la face de la lame, ni le trou d'anneau de la tête.
S'il n'y a ni entaille ni alvéole visible, renvoie des listes vides et explique pourquoi dans "note".
Appelle l'outil place_markers.`;

const point = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 };

export const TOOL = {
  name: 'place_markers',
  description: "Donne la droite de référence de la lame, le fond de chaque entaille (cuvette) et le centre de chaque alvéole ou perçage.",
  input_schema: {
    type: 'object',
    properties: {
      reference_line: {
        type: 'object',
        properties: { start: point, end: point },
        required: ['start', 'end'],
      },
      cuts: {
        type: 'array',
        maxItems: MAX_MARKERS,
        items: { type: 'object', properties: { bottom: point }, required: ['bottom'] },
      },
      holes: {
        type: 'array',
        maxItems: 40,
        items: {
          type: 'object',
          properties: { type: { type: 'string', enum: ['alveole', 'percage'] }, center: point },
          required: ['type', 'center'],
        },
      },
      note: { type: 'string', description: 'Remarque courte (qualité, orientation, doute).' },
    },
    required: ['reference_line', 'cuts'],
  },
};

const isPt = (p: unknown): p is Point =>
  Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && Number.isFinite(v));

/**
 * Construit les repères : pour chaque fond d'entaille, segment perpendiculaire à la lame,
 * du fond d'entaille jusqu'à son pied sur la droite de référence. Coordonnées de la photo originale.
 */
export function parseMarkers(input: unknown, scale: number, width: number, height: number): AiMarkersResult {
  const data = (input ?? {}) as { reference_line?: { start?: unknown; end?: unknown }; cuts?: unknown; note?: unknown };
  const note = typeof data.note === 'string' ? data.note.slice(0, 500) : '';
  const s = data.reference_line?.start;
  const e = data.reference_line?.end;
  if (!isPt(s) || !isPt(e)) return { annotations: [], note: note || 'Droite de référence de la lame absente.' };
  const start: Point = [s[0] / scale, s[1] / scale];
  const end: Point = [e[0] / scale, e[1] / scale];
  const len = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (len < 10) return { annotations: [], note: note || 'Droite de référence de la lame invalide.' };
  const ux = (end[0] - start[0]) / len;
  const uy = (end[1] - start[1]) / len;

  const inside = (p: Point) => p[0] >= 0 && p[0] < width && p[1] >= 0 && p[1] < height;
  const cuts = (Array.isArray(data.cuts) ? data.cuts : [])
    .map((c) => (c as { bottom?: unknown } | null)?.bottom)
    .filter(isPt)
    .map((b): Point => [b[0] / scale, b[1] / scale])
    .filter(inside)
    .map((bottom) => {
      // Position le long de la lame et pied de la perpendiculaire sur la droite de référence.
      const t = (bottom[0] - start[0]) * ux + (bottom[1] - start[1]) * uy;
      const foot: Point = [start[0] + t * ux, start[1] + t * uy];
      return { t, bottom, foot };
    })
    .filter(({ foot, bottom }) => inside(foot) && Math.hypot(foot[0] - bottom[0], foot[1] - bottom[1]) >= 2)
    .sort((a, b) => a.t - b.t);

  // Doublons : deux fonds d'entaille trop proches le long de la lame = une seule entaille.
  const minGap = Math.max(4, len * 0.03);
  const kept: typeof cuts = [];
  for (const c of cuts) {
    if (kept.length && c.t - kept[kept.length - 1].t < minGap) continue;
    kept.push(c);
  }
  return {
    annotations: kept.slice(0, MAX_MARKERS).map(({ bottom, foot }) => [bottom, foot]),
    note,
  };
}

/** Alvéoles et points de perçage renvoyés par Claude, remis à l'échelle de la photo originale. */
export function parseHoles(input: unknown, scale: number, width: number, height: number): Array<{ type: 'alveole' | 'percage'; center: Point }> {
  const raw = (input as { holes?: unknown } | null)?.holes;
  return (Array.isArray(raw) ? raw : [])
    .map((h) => h as { type?: unknown; center?: unknown })
    .filter((h) => isPt(h.center))
    .map((h) => ({ type: h.type === 'percage' ? ('percage' as const) : ('alveole' as const), center: [(h.center as Point)[0] / scale, (h.center as Point)[1] / scale] as Point }))
    .filter(({ center: [x, y] }) => x >= 0 && x < width && y >= 0 && y < height)
    .slice(0, 40);
}

/**
 * Nuage de points dans le cadre de l'échelle : X = distance le long de l'axe X depuis l'origine
 * (épaulement), Y = distance depuis l'axe X (dos de la lame) ; en mm si mmPerPx est connu.
 * Les cuvettes donnent aussi un repère [fond, pied sur l'axe X], perpendiculaire à la lame.
 */
export function buildPointCloud(
  cuts: Point[],
  holes: Array<{ type: 'alveole' | 'percage'; center: Point }>,
  frame: AiFrame,
  mmPerPx: number | null,
  /** Photo → plan de la clé (mm), si la perspective est connue. */
  toMm?: (p: Point) => Point,
): { annotations: Array<[Point, Point]>; points: AiPoint[] } {
  const [ox, oy] = frame.origin;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const toFrame = (p: Point) => {
    const dx = p[0] - ox;
    const dy = p[1] - oy;
    return { x: dx * frame.u[0] + dy * frame.u[1], y: dx * frame.n[0] + dy * frame.n[1] };
  };
  const items = [
    ...cuts.map((p) => ({ type: 'cuvette' as AiPointType, p })),
    ...holes.map((h) => ({ type: h.type as AiPointType, p: h.center })),
  ]
    .map((it) => ({ ...it, ...toFrame(it.p) }))
    .sort((a, b) => a.x - b.x || a.y - b.y);
  const points: AiPoint[] = items.map((it, i) => {
    const mm = toMm ? toMm(it.p) : null;
    return {
      numero: i + 1,
      type: it.type,
      image_px: [r2(it.p[0]), r2(it.p[1])],
      x_px: r2(it.x),
      y_px: r2(it.y),
      x_mm: mm ? r3(mm[0]) : mmPerPx ? r3(it.x * mmPerPx) : null,
      y_mm: mm ? r3(mm[1]) : mmPerPx ? r3(it.y * mmPerPx) : null,
    };
  });
  const annotations = items
    .filter((it) => it.type === 'cuvette')
    .map((it): [Point, Point] => [it.p, [ox + it.x * frame.u[0], oy + it.x * frame.u[1]]]);
  return { annotations, points };
}
