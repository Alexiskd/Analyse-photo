/**
 * Étapes du chargement d'une photo : chaque outil utilisé est nommé pendant qu'il travaille, puis coché avec ce qu'il a
 * trouvé. Les quatre étapes « serveur » (détourage → axe X) sont rendues par un seul appel : elles sont cochées ensemble.
 */
export type EtapeId = 'preparation' | 'envoi' | 'detourage' | 'agrandissement' | 'orientation' | 'butee' | 'axe' | 'profil' | 'type';
export type EtapeEtat = 'attente' | 'encours' | 'ok' | 'erreur' | 'saute';

export const ETAPES: Array<{ id: EtapeId; label: string; outil: string }> = [
  { id: 'preparation', label: 'Préparation de la photo', outil: 'orientation, taille et qualité (navigateur)' },
  { id: 'envoi', label: 'Envoi au serveur', outil: 'photo enregistrée dans cleservia' },
  { id: 'detourage', label: 'Repérage de la clé', outil: 'contours fermés, fond relié au bord' },
  { id: 'agrandissement', label: 'Recadrage et upscale', outil: 'zone de la clé agrandie (Real-ESRGAN ou Lanczos)' },
  { id: 'orientation', label: 'Orientation', outil: 'tête à gauche, dents en haut' },
  { id: 'butee', label: 'Cran de butée et pointe', outil: 'épaulement, bout de la lame' },
  { id: 'axe', label: 'Axe X', outil: 'dos de la lame, bas de la tête' },
  { id: 'profil', label: 'Profil dense et creux', outil: 'un repère par pixel, creux validés' },
  { id: 'type', label: 'Type de clé', outil: 'ébauche, taillée, nombre de profils' },
];

export type EtapesEtat = Record<EtapeId, { etat: EtapeEtat; note?: string }>;

export const etapesVides = (): EtapesEtat => Object.fromEntries(ETAPES.map((e) => [e.id, { etat: 'attente' as EtapeEtat }])) as EtapesEtat;

/** Étape en cours (la première), nombre d'étapes terminées et pipeline actif ou non. */
export function avancement(s: EtapesEtat) {
  const courante = ETAPES.find((e) => s[e.id].etat === 'encours') ?? null;
  const finies = ETAPES.filter((e) => ['ok', 'saute', 'erreur'].includes(s[e.id].etat)).length;
  return { courante, finies, total: ETAPES.length, actif: !!courante };
}
