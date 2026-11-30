/**
 * Données corrigées d'un scan : ce que l'app a mesuré, repris avec les réponses du formulaire rempli par l'utilisateur.
 *
 * Chaque questionnaire dit ce qui était juste et ce qui ne l'était pas ; les réponses qui portent une valeur réelle
 * (type de clé, nombre de creux, double profil, marque, profondeurs réelles en mm, écart d'échelle) remplacent la
 * valeur mesurée. Le résultat est enregistré avec le scan (colonne « corrige » de la table photos) : la base garde à la
 * fois la mesure d'origine et la donnée corrigée, avec la liste lisible des corrections. Les réponses sans valeur
 * (butée trop vers la tête, pointe trop courte, axe trop haut…) sont gardées comme placements à corriger.
 * Partie pure : testable sans base.
 */
import type { ScanForm } from './learning-store';

/** Ce que l'app a mesuré sur le scan. */
export interface DonneesMesurees {
  cleType: string | null;
  creux: number | null;
  nbProfils: number | null;
  marque: string | null;
  reference: string | null;
  /** Échelle du scan (mm par px), null sans échelle. */
  mmPerPx: number | null;
  /** Profondeur des repères en mm (butée → pointe), vide sans échelle. */
  profondeursMm: Array<number | null>;
}

export interface DonneesCorrigees extends DonneesMesurees {
  /** Date de la dernière correction et nombre de questionnaires pris en compte. */
  date: string;
  questionnaires: number;
  /** Facteur appliqué à l'échelle d'après l'avis « mesures trop grandes / trop petites » (1 = inchangée). */
  facteurEchelle: number;
  /** Origine de chaque profondeur : saisie dans le formulaire, mesure reprise avec l'échelle corrigée, ou mesure gardée. */
  sourcesProfondeurs: Array<'saisie' | 'echelle' | 'mesure'>;
  /** Corrections apportées, lisibles (« creux : 4 → 5 »). */
  corrections: string[];
  /** Valeurs mesurées que le formulaire a confirmées. */
  confirmes: string[];
  /** Placements signalés faux, sans valeur de remplacement (butée, pointe, axe, orientation, repères). */
  placements: string[];
  /** Mesures d'origine, gardées à côté des données corrigées. */
  mesure: DonneesMesurees;
}

const TYPE: Record<string, string> = { taillee: 'clé taillée', ebauche: 'ébauche' };
const ECART: Record<string, string> = { petit: 'petit écart', moyen: 'écart moyen', grand: 'grand écart' };
const r2 = (v: number) => Math.round(v * 100) / 100;
const vide = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

/** Plusieurs questionnaires sur le même scan : la réponse la plus récente à chaque question l'emporte. */
export function fusionnerReponses(list: ScanForm[]): ScanForm {
  const out: Record<string, unknown> = {};
  for (const r of list) for (const [k, v] of Object.entries(r ?? {})) if (!vide(v)) out[k] = v;
  return out as ScanForm;
}

/** Facteur d'échelle de l'avis « échelle » : mesures trop petites de 3 % → × 1,03 ; trop grandes de 3 % → ÷ 1,03. */
export function facteurEchelle(r: ScanForm): number {
  if (r.echelle !== 'trop-grande' && r.echelle !== 'trop-petite') return 1;
  const pct = r.echelleEcart ? Number(r.echelleEcart) : 3;
  return r.echelle === 'trop-petite' ? 1 + pct / 100 : 1 / (1 + pct / 100);
}

/** Applique les réponses du formulaire aux mesures du scan. */
export function corrigerDonnees(m: DonneesMesurees, r: ScanForm, questionnaires = 1, date: string = new Date().toISOString()): DonneesCorrigees {
  const corrections: string[] = [];
  const confirmes: string[] = [];
  const placements: string[] = [];
  const change = <T>(nom: string, avant: T, apres: T, dire: (v: T) => string) => {
    if (avant === apres) confirmes.push(`${nom} : ${dire(apres)}`);
    else corrections.push(`${nom} : ${avant === null ? 'non mesuré' : dire(avant)} → ${dire(apres)}`);
    return apres;
  };
  // Type de clé, puis nombre de creux (une ébauche n'a aucun creux).
  let cleType = m.cleType;
  if (r.cleTypeReel === 'taillee' || r.cleTypeReel === 'ebauche') cleType = change('type', m.cleType, r.cleTypeReel, (v) => TYPE[v ?? ''] ?? String(v));
  let creux = m.creux;
  if (typeof r.creuxReel === 'number' && r.creuxReel >= 0) creux = change('creux', m.creux, Math.round(r.creuxReel), String);
  else if (r.cleTypeReel === 'ebauche' && m.creux) creux = change('creux', m.creux, 0, String);
  let nbProfils = m.nbProfils;
  if (r.doubleProfil === 'oui' || r.doubleProfil === 'non') nbProfils = change('profils', m.nbProfils, r.doubleProfil === 'oui' ? 2 : 1, (v) => (v === 2 ? 'double profil' : '1 profil'));
  let marque = m.marque;
  const saisie = r.marque?.trim();
  if (saisie) marque = change('marque', m.marque ? m.marque.toUpperCase() : null, saisie.toUpperCase(), (v) => String(v));
  // Échelle : l'avis donne un facteur ; les profondeurs mesurées le suivent.
  const k = facteurEchelle(r);
  let mmPerPx = m.mmPerPx;
  if (k !== 1) {
    corrections.push(`échelle : mesures ${r.echelle === 'trop-petite' ? 'trop petites' : 'trop grandes'} de ${r.echelleEcart ?? '3'} % → × ${k.toFixed(4)}`);
    if (mmPerPx) mmPerPx = Math.round(mmPerPx * k * 1e6) / 1e6;
  } else if (r.echelle === 'ok') confirmes.push('échelle : juste');
  // Profondeurs : la valeur réelle saisie remplace la mesure ; sinon la mesure suit l'échelle corrigée.
  const reelles = Array.isArray(r.profondeursReelles) ? r.profondeursReelles : [];
  const n = Math.max(m.profondeursMm.length, reelles.length);
  const profondeursMm: Array<number | null> = [];
  const sourcesProfondeurs: DonneesCorrigees['sourcesProfondeurs'] = [];
  let saisies = 0, ecartMax = 0;
  for (let i = 0; i < n; i++) {
    const reel = reelles[i], mes = m.profondeursMm[i] ?? null;
    if (typeof reel === 'number' && Number.isFinite(reel) && reel >= 0) {
      profondeursMm.push(r2(reel));
      sourcesProfondeurs.push('saisie');
      saisies++;
      if (mes !== null) ecartMax = Math.max(ecartMax, Math.abs(reel - mes));
    } else {
      profondeursMm.push(mes === null ? null : r2(mes * k));
      sourcesProfondeurs.push(k !== 1 && mes !== null ? 'echelle' : 'mesure');
    }
  }
  if (saisies) corrections.push(`profondeurs : ${saisies} valeur${saisies > 1 ? 's' : ''} réelle${saisies > 1 ? 's' : ''} saisie${saisies > 1 ? 's' : ''}${ecartMax ? ` (écart max ${r2(ecartMax)} mm avec la mesure)` : ''}`);
  else if (r.profondeurs === 'justes') confirmes.push('profondeurs : justes');
  else if (r.profondeurs === 'trop-profondes' || r.profondeurs === 'pas-assez') placements.push(`profondeurs ${r.profondeurs === 'trop-profondes' ? 'trop grandes' : 'trop petites'} (sans valeur réelle saisie)`);
  // Placements signalés faux : pas de valeur de remplacement, gardés pour le suivi.
  const e = (v?: string) => (v && ECART[v] ? `, ${ECART[v]}` : '');
  if (r.butee === 'trop-tete' || r.butee === 'trop-pointe') placements.push(`cran de butée trop vers la ${r.butee === 'trop-tete' ? 'tête' : 'pointe'}${e(r.buteeEcart)}`);
  else if (r.butee === 'ok') confirmes.push('cran de butée : juste');
  if (r.pointe === 'courte' || r.pointe === 'longue') placements.push(`pointe placée trop ${r.pointe}${e(r.pointeEcart)}`);
  else if (r.pointe === 'mal') placements.push('pointe mal placée');
  else if (r.pointe === 'ok') confirmes.push('pointe : juste');
  if (r.axe === 'trop-haut' || r.axe === 'trop-bas') placements.push(`axe X ${r.axe === 'trop-haut' ? 'trop haut' : 'trop bas'}${e(r.axeEcart)}`);
  else if (r.axe === 'ok') confirmes.push('axe X : juste');
  if (r.reperage === 'fond' || r.reperage === 'rogne') placements.push(r.reperage === 'fond' ? 'repérage : fond pris pour la clé' : 'repérage : clé rognée');
  else if (r.reperage === 'ok') confirmes.push('repérage : juste');
  if (typeof r.teteDecalage === 'number' && r.teteDecalage) placements.push(`bas de la tête replacé à la main (${r.teteDecalage > 0 ? '+' : ''}${Math.round(r.teteDecalage * 1000) / 10} % de la hauteur de tête)`);
  else if (r.tete === 'trop-haut' || r.tete === 'trop-bas') placements.push(`bas de la tête ${r.tete === 'trop-haut' ? 'trop haut' : 'trop bas'}${e(r.teteEcart)}`);
  else if (r.tete === 'ok') confirmes.push('tête : juste');
  if (typeof r.teteInclinaison === 'number' && Math.abs(r.teteInclinaison) > 0.0015) placements.push(`tête réorientée à la main (${r.teteInclinaison > 0 ? '+' : ''}${(Math.round((r.teteInclinaison * 1800) / Math.PI) / 10).toString()}°)`);
  if (r.orientation && r.orientation !== 'ok') placements.push(`orientation : ${{ miroir: 'en miroir', retournee: 'retournée', 'pointe-haute': 'pointe trop haute', 'pointe-basse': 'pointe trop basse' }[r.orientation]}${e(r.orientationEcart)}`);
  if (r.reperes && r.reperes !== 'ok') placements.push(`repères ${{ faux: 'faux', manquants: 'manquants', trop: 'en trop' }[r.reperes]}`);
  if (r.positionCreux === 'vers-tete' || r.positionCreux === 'vers-pointe') placements.push(`repères décalés vers la ${r.positionCreux === 'vers-tete' ? 'tête' : 'pointe'}`);
  return {
    cleType, creux, nbProfils, marque, reference: m.reference, mmPerPx, profondeursMm,
    date, questionnaires, facteurEchelle: Math.round(k * 10000) / 10000, sourcesProfondeurs, corrections, confirmes, placements, mesure: m,
  };
}

/** Réponses qui décrivent l'état du scan (et non un déplacement) : apprises une seule fois par scan. */
const ETATS: Array<keyof ScanForm> = [
  'cleTypeReel', 'creuxReel', 'reperes', 'doubleProfil', 'profondeursReelles', 'profondeurs', 'reperage', 'ombre', 'tete',
  'orientation', 'nettete', 'eclairage', 'qualite', 'echelle', 'pointeForme', 'marque',
];

/**
 * Un même scan corrigé à la main envoie plusieurs questionnaires de suite (un toutes les quelques secondes) : sans
 * filtre, la même réponse (« 4 creux réels », « repères faux »…) réentraînait les outils à chaque envoi et poussait
 * les réglages bien au-delà de la correction (sensibilité des creux 0,59 → 0,84 sur un seul scan). Ne garde que ce qui
 * est NOUVEAU par rapport aux réponses déjà apprises pour ce scan ; les déplacements (butée, pointe, axe, repères,
 * tête) restent, chacun étant un nouveau pas. Nombre de creux réels changé : seul l'écart à la réponse précédente est
 * appris (creux « détectés » remplacés par la réponse précédente).
 */
export function nouvellesReponses(r: ScanForm, deja: ScanForm | null): { a: ScanForm; ignorees: string[] } {
  if (!deja) return { a: r, ignorees: [] };
  const a: ScanForm = { ...r };
  const ignorees: string[] = [];
  for (const k of ETATS) {
    if (vide(r[k])) continue;
    if (JSON.stringify(r[k]) === JSON.stringify(deja[k])) {
      delete a[k];
      ignorees.push(k);
    }
  }
  if (typeof a.creuxReel === 'number' && typeof deja.creuxReel === 'number' && deja.creuxReel >= 0) a.creuxDetectes = deja.creuxReel;
  return { a, ignorees };
}
