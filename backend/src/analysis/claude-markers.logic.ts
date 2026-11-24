/** Requête et lecture de la réponse de l'API Claude pour les repères IA (sans dépendance Nest). */
import { AiMarkersResult, Point } from './analysis.types';

/** Côté le plus long envoyé à Claude (résolution native des modèles haute définition). */
export const AI_MAX_EDGE = 2576;
const MAX_MARKERS = 20;

export const PROMPT = (w: number, h: number) => `Cette photo (${w} × ${h} pixels) montre une clé plate (type Yale / cylindre européen) posée à plat, vue de face, avec éventuellement une pièce de 2 € comme référence.
Les entailles (creux en V ou à fond plat) sont découpées sur le bord de la lame ; une clé plate réversible en a sur les deux bords.
Repère chaque entaille de chaque bord taillé, de l'épaulement (côté tête) vers la pointe.
Pour chaque entaille, donne deux points en pixels de CETTE image (origine en haut à gauche, x vers la droite, y vers le bas) :
- "edge" : le point sur la ligne du bord d'origine de la lame (droite qui relie les sommets non taillés entre les entailles), à l'aplomb du fond de l'entaille ;
- "bottom" : le point le plus profond du fond de l'entaille.
Ne confonds pas les rainures longitudinales du profil (sur la face de la lame) avec des entailles.
N'indique que les entailles réellement visibles. S'il n'y a pas de clé taillée visible, renvoie une liste vide et explique pourquoi dans "note".
Appelle l'outil place_markers.`;

export const TOOL = {
  name: 'place_markers',
  description: 'Place un repère visuel (segment) sur chaque entaille de la clé.',
  input_schema: {
    type: 'object',
    properties: {
      markers: {
        type: 'array',
        maxItems: MAX_MARKERS,
        items: {
          type: 'object',
          properties: {
            edge: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
            bottom: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
          },
          required: ['edge', 'bottom'],
        },
      },
      note: { type: 'string', description: 'Remarque courte (qualité, orientation, doute).' },
    },
    required: ['markers'],
  },
};

const isPt = (p: unknown): p is Point =>
  Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && Number.isFinite(v));

/** Convertit la réponse de l'outil en repères dans le repère de la photo originale. */
export function parseMarkers(input: unknown, scale: number, width: number, height: number): AiMarkersResult {
  const data = (input ?? {}) as { markers?: unknown; note?: unknown };
  const raw = Array.isArray(data.markers) ? data.markers : [];
  const inside = (p: Point) => p[0] >= 0 && p[0] < width && p[1] >= 0 && p[1] < height;
  const annotations: Array<[Point, Point]> = [];
  for (const m of raw.slice(0, MAX_MARKERS)) {
    const { edge, bottom } = (m ?? {}) as { edge?: unknown; bottom?: unknown };
    if (!isPt(edge) || !isPt(bottom)) continue;
    const a: Point = [edge[0] / scale, edge[1] / scale];
    const b: Point = [bottom[0] / scale, bottom[1] / scale];
    if (inside(a) && inside(b)) annotations.push([a, b]);
  }
  return { annotations, note: typeof data.note === 'string' ? data.note.slice(0, 500) : '' };
}
