/**
 * Base « cleservia » : pour chaque photo envoyée, ses paramètres (taille, caractéristiques de l'ombre) et son rendu
 * (bande retirée, vignette du détourage, type de clé, nombre de creux, avis), plus les réglages ajustés par les avis.
 *
 * Postgres Render si DATABASE_URL est défini (base « cleservia »), sinon un fichier JSON local
 * (CLESERVIA_FILE, défaut data/cleservia.json).
 */
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { ReperageOptions, reperageOptions } from '../detourage/reperage';
import { Descripteurs, perceptrons } from './perceptrons';
import { typeFromStats, typeRule } from '../mesure/type-cle';
import { PROFONDEUR_OUTILS } from '../mesure/sous-outils';
import { capaciteStockage, paliersStockage } from './stockage';
import { Verdict as VerdictModele, echantillonsClasse, empreinte, reentrainerPerceptron, reentrainerRegression } from './reentrainement';
import { DonneesCorrigees, DonneesMesurees, corrigerDonnees, fusionnerReponses, nouvellesReponses } from './correction';
import { EchelleEstimee, EchelleQuery, EchelleSaisie, coteAttendue, estimerEchelle, plausible, zoomFeatures } from '../mesure/echelle-estimee';

export type Verdict = 'ok' | 'ombre' | 'rogne';
/** Ampleur d'une erreur signalée : multiplie le pas de correction (× 0,5, × 1, × 2). */
export type Ecart = 'petit' | 'moyen' | 'grand';
const ECART: Record<Ecart, number> = { petit: 0.5, moyen: 1, grand: 2 };
const m = (e?: Ecart) => (e ? ECART[e] : 1);
export type KeyKind = 'taillee' | 'ebauche';

/**
 * Seuil « clé taillée » : au moins 2 creux. Sur certaines ébauches le cran de butée (mal placé) ressort comme un creux :
 * 1 creux ou moins = ébauche.
 */
export const MIN_CREUX_TAILLEE = 2;

/** Réponses du questionnaire rempli par l'utilisateur après un scan. */
export interface ScanForm {
  /** Type réel de la clé (enregistré avec le questionnaire). */
  cleTypeReel?: KeyKind | 'inconnu';
  /** Nombre réel de creux (règle la sensibilité de détection des creux). */
  creuxReel?: number | null;
  /** Creux détectés par l'app au moment du scan. */
  creuxDetectes?: number | null;
  ombre?: Verdict | 'sans';
  ombreIntensite?: Ecart;
  butee?: 'ok' | 'trop-tete' | 'trop-pointe';
  buteeEcart?: Ecart;
  /** Pointe : juste, trop courte (avant la vraie pointe), trop longue (au-delà) ; « mal » = ancien formulaire. */
  pointe?: 'ok' | 'courte' | 'longue' | 'mal';
  pointeEcart?: Ecart;
  /** Forme réelle du bout (comparée à la forme mesurée, enregistrée pour l'affinage). */
  pointeForme?: 'pointue' | 'arrondie' | 'coupee';
  reperes?: 'ok' | 'faux' | 'manquants' | 'trop';
  profondeurs?: 'justes' | 'trop-profondes' | 'pas-assez';
  positionCreux?: 'ok' | 'vers-tete' | 'vers-pointe';
  /** Repérage de la clé (remplace le détourage, retiré) : juste, fond pris pour la clé, clé rognée. */
  reperage?: 'ok' | 'fond' | 'rogne';
  nettete?: 'nette' | 'legere' | 'floue';
  eclairage?: 'bon' | 'sombre' | 'surexpose' | 'reflets';
  fond?: 'clair' | 'fonce' | 'motif' | 'encombre';
  prise?: 'face' | 'inclinee';
  marque?: string;
  /** Clé à double profil (deux bords à dent) ? (anciennement « clé réversible »). */
  doubleProfil?: 'oui' | 'non';
  axeEcart?: Ecart;
  axeIncline?: 'oui' | 'non';
  echelleEcart?: '1' | '3' | '5';
  /** Note globale du scan (1 → 5). */
  note?: number | null;
  /** Profondeurs réelles des creux (mm, du fond au bas de la clé), dans l'ordre butée → pointe ; null = non mesurée. */
  profondeursReelles?: Array<number | null>;
  qualite?: 'bonne' | 'floue' | 'sombre' | 'reflets';
  /** Orientation affichée : juste, en miroir (tête à droite) ou retournée (dents en bas). */
  orientation?: 'ok' | 'miroir' | 'retournee' | 'pointe-haute' | 'pointe-basse';
  /** Ampleur de l'inclinaison signalée (pointe trop haute / trop basse). */
  orientationEcart?: Ecart;
  /** Corrections d'orientation déjà appliquées par les perceptrons au moment du scan. */
  miroirApplique?: boolean;
  retourneeApplique?: boolean;
  /** Axe X (bas de la tête) : juste, trop haut (dans la clé) ou trop bas (sous la clé, dans l'ombre). */
  axe?: 'ok' | 'trop-haut' | 'trop-bas';
  /** Échelle en mm : juste, mesures trop grandes ou trop petites. */
  echelle?: 'ok' | 'trop-grande' | 'trop-petite';
  /** Éléments à optimiser en priorité (cases cochées). */
  priorites?: string[];
  commentaire?: string;
}

/** Résumé d'un réentraînement du modèle sur les scans corrigés. */
export interface Reentrainement {
  version: number;
  date: string;
  /** Scans corrigés utilisés (avec leurs descripteurs) et exemples tirés de leurs réponses. */
  scans: number;
  exemples: number;
  /** Scans enregistrés, scans corrigés par un formulaire, et échelles saisies reprises. */
  scansTotal?: number;
  scansCorriges?: number;
  echelles?: number;
  /** Perceptrons remplacés par leur version réentraînée, et perceptrons en modèle étendu. */
  remplaces: number;
  etendus: number;
  dureeMs: number;
  perceptrons: Array<{
    cle: string; exemples: number; decision: 'garde' | 'simple' | 'etendu'; perteAvant: number; perteApres: number; taille: 'simple' | 'etendu'; raison: string;
    /** Empreinte des exemples : inchangée à la réadaptation suivante → perceptron non recalculé. */
    empreinte?: string;
    /** Mesure de l'erreur : perte logarithmique (reconnaissance) ou carré moyen de l'écart (réglage). */
    mesure?: 'log' | 'carre';
  }>;
}
/** Version du réentraînement : une version plus récente le rejoue une fois au démarrage. */
const REENTRAINEMENT_VERSION = 2;
/** Réentraînement automatique tous les N questionnaires. */
const REENTRAINEMENT_TOUS_LES = 10;
/**
 * Outils refaits : les scans d'avant cette date ont été jugés avec l'ancien outil et ne sont pas repris au réentraînement
 * (cran de butée en deux passes, 27 nov. 2026).
 */
const OUTIL_REFAIT: Record<string, string> = { 'butee/fiabilite': '2026-11-27T12:50:00.000Z', 'cran/est-cran': '2026-11-27T12:50:00.000Z' };

/** Version du calibrage (stockée en [3] des réglages) : un calibrage plus récent est rejoué au démarrage. */
export const CALIBRATION_VERSION = 9;
/** Pas de correction de la butée par avis (fraction de la longueur butée → pointe). */
const BUTEE_STEP = 0.015;
/** Pas de correction de la pointe par avis (fraction de la longueur butée → pointe). */
const POINTE_STEP = 0.015;
/** Pas de correction de l'horizontalité par avis (radians, ≈ 0,6°). */
const ALIGN_STEP = 0.01;
/** Pas de correction de l'axe X par avis (fraction de la largeur de la clé). */
const AXE_STEP = 0.04;
/** Pas de correction de l'échelle par avis (log du facteur, ≈ 3 %). */
const ECHELLE_STEP = 0.03;
/** Exposant de la correction de sensibilité : sens × (détectés / réels)^k. */
const CREUX_EXPONENT = 0.35;

/**
 * Réglages appris des questionnaires et avis : [0] sensibilité des creux (× seuil de proéminence), [1] et [2] retirés
 * (seuils de l'ancienne gomme d'ombre du détourage, toujours 0), [3] version du calibrage, [4] décalage appris du cran
 * de butée (fraction de la longueur butée → pointe, + vers la pointe).
 */
export const REGLAGES_PRIOR = [1, 0, 0, CALIBRATION_VERSION, 0];
/** Pas d'affinage des outils du repérage (log du seuil des contours, borne d'ombre). */
const REPERAGE_STEP = 0.15;
const OMBRE_STEP = 0.02;

/** Retrait de l'outil tête (calibrage v8) : ses perceptrons, leur historique et ses réponses de questionnaire. */
export const RETRAIT_TETE_SQL = `
DELETE FROM perceptrons WHERE outil = 'tete';
DELETE FROM ponderations WHERE modele LIKE 'perceptron:tete/%';
UPDATE scan_feedback SET reponses = reponses - 'tete' - 'teteEcart' - 'teteDecalage' - 'teteInclinaison'
  WHERE reponses ?| array['tete', 'teteEcart', 'teteDecalage', 'teteInclinaison'];
UPDATE placements SET mesures = jsonb_set(mesures, '{corrections}', (mesures->'corrections') - 'teteBasPx' - 'teteHautPx' - 'teteInclinaison')
  WHERE jsonb_typeof(mesures->'corrections') = 'object' AND (mesures->'corrections') ?| array['teteBasPx', 'teteHautPx', 'teteInclinaison'];`;

/**
 * Retrait des données du détourage (outil supprimé, remplacé par le repérage) dans cleservia, une seule fois
 * (calibrage v7) : poids et historique de ses perceptrons, paramètres et rendus de la gomme enregistrés avec chaque
 * photo, réponses « détourage » des questionnaires. Les scans, placements, mesures et références restent.
 */
export const RETRAIT_DETOURAGE_SQL = `
DELETE FROM perceptrons WHERE outil = 'detourage';
DELETE FROM ponderations WHERE modele LIKE 'perceptron:detourage/%';
UPDATE photos SET params = params - 'options' - 'features' - 'columns'
  WHERE params ?| array['options', 'features', 'columns'];
UPDATE photos SET rendu = rendu - 'detourage' - 'complementContour' - 'sides'
  WHERE rendu ?| array['detourage', 'complementContour', 'sides'];
UPDATE scan_feedback SET detourage = NULL, reponses = reponses - 'detourage' - 'detourageZones'
  WHERE detourage IS NOT NULL OR reponses ?| array['detourage', 'detourageZones'];`;

export interface KindInput {
  creux: number;
  depthMax: number;
  depthStd: number;
  nominal: number;
  removedPercent: number;
}

export interface PhotoRecord {
  id: string;
  createdAt: string;
  width: number;
  height: number;
  params: Record<string, unknown>;
  rendu: Record<string, unknown>;
  thumbnail?: string;
  /** Photo du scan réduite (JPEG), en Postgres seulement. */
  image?: Buffer;
  feedback?: Verdict;
  /** Données corrigées par le formulaire rempli. */
  corrige?: DonneesCorrigees;
}

interface Model {
  weights: number[];
  updates: number;
}

export interface PgClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS shadow_model (
  name text PRIMARY KEY,
  weights jsonb NOT NULL,
  updates integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS photos (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  width integer,
  height integer,
  params jsonb,
  rendu jsonb,
  thumbnail text,
  feedback text
);
ALTER TABLE photos ADD COLUMN IF NOT EXISTS cle_type text;
-- Données corrigées par le formulaire rempli (mesure d'origine + valeurs corrigées + liste des corrections).
ALTER TABLE photos ADD COLUMN IF NOT EXISTS corrige jsonb;
ALTER TABLE photos ADD COLUMN IF NOT EXISTS creux integer;
CREATE TABLE IF NOT EXISTS scan_feedback (
  id bigserial PRIMARY KEY,
  photo_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cle_type_reel text,
  creux_reel integer,
  creux_detectes integer,
  ombre text,
  butee text,
  pointe text,
  reperes text,
  detourage text,
  qualite text,
  priorites text[],
  commentaire text,
  reponses jsonb,
  effets jsonb
);
-- Réponses déjà apprises d'un scan relues à chaque questionnaire (doublons écartés) : index par photo.
CREATE INDEX IF NOT EXISTS scan_feedback_photo ON scan_feedback (photo_id);
CREATE TABLE IF NOT EXISTS ponderations (
  id bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  modele text NOT NULL,
  poids jsonb NOT NULL,
  updates integer NOT NULL,
  source text,
  photo_id uuid
);
CREATE TABLE IF NOT EXISTS placements (
  id bigserial PRIMARY KEY,
  photo_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  butee jsonb,
  pointe jsonb,
  origine jsonb,
  axe_u jsonb,
  axe_n jsonb,
  longueur_px real,
  angle_deg real,
  miroir boolean,
  hauteur_dents_px real,
  cote_plat_px real,
  creux jsonb,
  reperes integer
);
-- Chaque scan est gardé : photo réduite (JPEG ≤ 1200 px) et mesures complètes de chaque placement (profil, creux en px
-- et en mm, échelles, référence).
ALTER TABLE photos ADD COLUMN IF NOT EXISTS image bytea;
ALTER TABLE placements ADD COLUMN IF NOT EXISTS mesures jsonb;
-- JPEG déjà compressé : stockage hors ligne sans tentative de compression.
ALTER TABLE photos ALTER COLUMN image SET STORAGE EXTERNAL;
-- Photo complète du scan (JPEG, version courante) : enregistrée dès l'envoi, relue par le serveur après un redémarrage.
-- Le navigateur ne garde plus aucune copie des scans.
ALTER TABLE photos ADD COLUMN IF NOT EXISTS original bytea;
ALTER TABLE photos ALTER COLUMN original SET STORAGE EXTERNAL;
-- Un seul placement par scan (le dernier calcul, en mm dès que l'échelle est posée) au lieu d'une ligne par recalcul :
-- doublons existants retirés (le plus récent est gardé), puis index unique sur photo_id (utilisé par l'upsert).
DELETE FROM placements a USING placements b WHERE a.photo_id = b.photo_id AND a.id < b.id;
DROP INDEX IF EXISTS placements_photo;
CREATE UNIQUE INDEX IF NOT EXISTS placements_photo_unique ON placements (photo_id);
CREATE INDEX IF NOT EXISTS photos_created ON photos (created_at);
CREATE INDEX IF NOT EXISTS scan_feedback_created ON scan_feedback (created_at);
CREATE INDEX IF NOT EXISTS placements_created ON placements (created_at);
-- Résumé par jour des scans effacés par la purge (jamais purgé) : le total de tous les scans faits reste connu.
CREATE TABLE IF NOT EXISTS cumul_jours (
  jour date PRIMARY KEY,
  scans integer NOT NULL DEFAULT 0,
  taillees integer NOT NULL DEFAULT 0,
  ebauches integer NOT NULL DEFAULT 0,
  creux integer NOT NULL DEFAULT 0,
  questionnaires integer NOT NULL DEFAULT 0
);
-- Compteur des services externes (Google Cloud Vision, Claude) : reconnaissance par le contour retirée, table effacée.
DROP TABLE IF EXISTS usage_externe;
-- Échelles saisies par l'utilisateur (une ligne par photo) : cotes réelles en mm, mêmes cotes en px (le zoom), type de
-- clé, taille de la photo. Base de l'échelle estimée ; jamais purgée (réglage, comme les références).
CREATE TABLE IF NOT EXISTS echelles_saisies (
  photo_id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  cle_type text,
  nb_profils integer,
  longueur_px real NOT NULL,
  largeur_px real,
  longueur_mm real,
  largeur_mm real,
  photo_w integer,
  photo_h integer
);
-- Journal de tout ce que l'utilisateur a saisi ou modifié pour un scan (échelle, nombre de creux, repères, barres,
-- axes, double profil, validation, fabricant / référence, modifications depuis le rapport), dans l'ordre.
CREATE TABLE IF NOT EXISTS actions_utilisateur (
  id bigserial PRIMARY KEY,
  photo_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  type text NOT NULL,
  details jsonb
);
CREATE INDEX IF NOT EXISTS actions_utilisateur_photo ON actions_utilisateur (photo_id, id);
CREATE TABLE IF NOT EXISTS references_cles (
  reference text PRIMARY KEY,
  libelle text NOT NULL,
  marque text,
  longueur_mm real,
  largeur_mm real,
  creux integer,
  echantillons integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS reference_profils (
  id bigserial PRIMARY KEY,
  reference text NOT NULL REFERENCES references_cles (reference) ON DELETE CASCADE,
  photo_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  cle_type text,
  longueur_px real,
  largeur_px real,
  ratio real,
  longueur_mm real,
  largeur_mm real,
  creux_detectes integer,
  signature jsonb,
  profil jsonb
);
CREATE INDEX IF NOT EXISTS reference_profils_ref ON reference_profils (reference);
-- Lot 7 : signature cran (outil « à cran ») + forme du bout (outil 5) de chaque profil.
ALTER TABLE reference_profils ADD COLUMN IF NOT EXISTS cran_bout jsonb;
-- Lot 8 : facteur d'échelle appris par référence (avis « Échelle en mm » du questionnaire).
ALTER TABLE references_cles ADD COLUMN IF NOT EXISTS facteur_echelle real NOT NULL DEFAULT 1;
ALTER TABLE references_cles ADD COLUMN IF NOT EXISTS avis_echelle integer NOT NULL DEFAULT 0;`;

/**
 * Tables de journal purgées quand la base est pleine (les plus anciennes lignes d'abord). La table « ponderations »
 * (historique des poids), « shadow_model » (poids courants) et les références (« references_cles »,
 * « reference_profils ») ne sont JAMAIS purgées.
 */
const LOG_TABLES = ['photos', 'scan_feedback', 'placements'] as const;
/** Taille max de la base avant purge (Mo) ; la base Render gratuite fait 1 Go (marge gardée pour le journal WAL). */
const MAX_DB_BYTES = Math.max(50, Number(process.env.CLESERVIA_MAX_MB) || 750) * 1024 * 1024;
/** Part des lignes les plus anciennes retirée à chaque passe de purge. */
const PURGE_FRACTION = 0.1;
/**
 * Stockage par paliers (scans sans limite, réglages jamais touchés) :
 * 1. les KEEP_ORIGINALS scans les plus récents (3 000 pour 750 Mo) gardent la photo complète (WebP), rechargeable telle quelle ;
 * 2. les suivants, jusqu'à KEEP_PREVIEWS (10 000 pour 750 Mo), ne gardent qu'un aperçu compressé (WebP 900 px, ≈ 25 Ko), encore rechargeable ;
 * 3. au-delà : plus d'image ni de descripteurs, seulement la vignette et les mesures (≈ 10 Ko par scan) ;
 * 4. si la base dépasse quand même MAX_DB_BYTES : les lignes les plus anciennes sont résumées par jour dans
 *    « cumul_jours » (jamais purgée) puis effacées.
 */
/** Paliers dimensionnés sur la taille maximale de la base (stockage.ts) ; variables d'environnement prioritaires. */
const PALIERS = paliersStockage(MAX_DB_BYTES / 1048576);
const KEEP_ORIGINALS = Math.max(5, Number(process.env.CLESERVIA_ORIGINAUX) || PALIERS.originaux);
const KEEP_PREVIEWS = Math.max(KEEP_ORIGINALS, Number(process.env.CLESERVIA_APERCUS) || PALIERS.apercus);
/** Historique des poids : dernières lignes gardées par modèle ; au-delà, une seule ligne par jour. */
const KEEP_HISTORY = 100;
const PREVIEW_EDGE = 900;

/** Placement d'un scan : butée, pointe, axes, repères « dent la plus haute » / « côté plat » et creux. */
/** Profondeurs des creux d'un scan, en mm (ordre butée → pointe ; null pour un creux sans échelle). */
export interface ScanDepths {
  id: string;
  createdAt: string;
  fichier: string | null;
  reference: string | null;
  cleType: string | null;
  /** Nombre de profils (1 = haut, 2 = double profil) et de creux trouvés par le profil dense. */
  nbProfils?: 1 | 2 | null;
  creux?: number | null;
  profondeursMm: Array<number | null>;
  /** Données corrigées par le formulaire rempli (null si aucun questionnaire). */
  corrige?: Pick<DonneesCorrigees, 'cleType' | 'creux' | 'nbProfils' | 'marque' | 'profondeursMm' | 'corrections' | 'placements' | 'date' | 'questionnaires'> | null;
}

/** Profondeurs en mm d'un placement : celles des repères (affichées sur la photo) si enregistrées, sinon celles des creux. */
function profondeursDe(m: Record<string, unknown> | null): Array<number | null> {
  const fin = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
  const creux = Array.isArray(m?.creux) ? (m!.creux as Array<Record<string, unknown>>) : [];
  const mm = Array.isArray(m?.profondeursReperesMm) && (m!.profondeursReperesMm as unknown[]).some((v) => fin(v) !== null)
    ? (m!.profondeursReperesMm as unknown[]).map(fin)
    : creux.map((c) => fin(c.profondeurMm));
  return mm.every((v) => v === null) ? [] : mm;
}

/** Mesures d'un scan telles que l'app les a enregistrées (photo + placement), avant toute correction. */
export function mesuresDuScan(cleType: unknown, creux: unknown, rendu: Record<string, unknown> | null, mesures: Record<string, unknown> | null): DonneesMesurees {
  const profil = (rendu?.profil as Record<string, unknown> | undefined) ?? {};
  const marquage = (rendu?.marquage as Record<string, unknown> | undefined) ?? {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    cleType: typeof cleType === 'string' ? cleType : typeof rendu?.cleType === 'string' ? (rendu.cleType as string) : null,
    creux: num(profil.creux) ?? num(creux) ?? num(rendu?.creux),
    nbProfils: num(profil.nbProfils),
    marque: typeof marquage.marque === 'string' ? marquage.marque : null,
    reference: typeof marquage.reference === 'string' ? marquage.reference : null,
    mmPerPx: num(mesures?.mmPerPx),
    profondeursMm: profondeursDe(mesures),
  };
}

export interface Placement {
  butee?: number[] | null;
  pointe?: number[] | null;
  origine?: number[] | null;
  u?: number[] | null;
  n?: number[] | null;
  longueurPx?: number | null;
  angleDeg?: number | null;
  miroir?: boolean;
  hauteurDentsPx?: number | null;
  cotePlatPx?: number | null;
  creux?: Array<{ x: number; profondeur: number }>;
  reperes?: number | null;
  /** Mesures du scan : unité, échelles, référence, statistiques et creux (px et mm). */
  mesures?: Record<string, unknown> | null;
}

const MAX_FILE_PHOTOS = 500;

/** Lot 13 : seuils du contrôle qualité fait dans le navigateur [netteté, sombre, reflets, bougé]. */
export const SEUILS_PHOTO_PRIOR = [60, 0.35, 0.04, 2.2];
const SEUILS_BORNES: Array<[number, number]> = [[10, 400], [0.1, 0.8], [0.005, 0.2], [1.3, 5]];
const clampSeuils = (w: number[]) => SEUILS_PHOTO_PRIOR.map((d, i) => {
  const v = Number(w[i]);
  return Number.isFinite(v) ? Math.max(SEUILS_BORNES[i][0], Math.min(SEUILS_BORNES[i][1], Math.round(v * 1000) / 1000)) : d;
});

class LearningStore {
  private reglages: Model = { weights: [...REGLAGES_PRIOR], updates: 0 };
  private seuilsPhotoModel: Model = { weights: [...SEUILS_PHOTO_PRIOR], updates: 0 };
  /** Mises à jour déjà écrites dans l'historique « ponderations », par modèle. */
  private logged: Record<string, number> = {};
  private writes = 0;
  private placementsFile: Array<{ photoId: string; createdAt: string } & Placement> = [];
  private forms: Array<{ photoId: string; createdAt: string; reponses: ScanForm; effets: string[] }> = [];
  /** Actions de l'utilisateur (sans base) : en mémoire seulement. */
  private actionsFile: Array<{ photoId: string; created_at: string; type: string; details: unknown }> = [];
  private pg: PgClient | null = null;
  /** Recalibrage v6 : perceptrons du cran à remettre à zéro une fois la banque chargée. */
  private resetCran = false;
  private file: { reglages?: Model; forms?: LearningStore['forms']; placements?: LearningStore['placementsFile']; photos: PhotoRecord[] } | null = null;
  private loading: Promise<void> | null = null;
  private saving = Promise.resolve();
  backend: 'postgres' | 'fichier' | 'mémoire' = 'mémoire';

  /** Chargement unique (connexion, schéma, réglages). Une base injoignable ne bloque jamais le détourage. */
  load(): Promise<void> {
    this.loading ??= this.doLoad()
      .catch((e: Error) => {
        console.warn(`[cleservia] base indisponible (${e.message}) : modèle en mémoire.`);
        this.pg = null;
        this.backend = 'mémoire';
      })
      // Banque de perceptrons des outils (même base) : chargée après le schéma de cleservia.
      .then(() => perceptrons.load(this.pg))
      .then(() => {
        if (!this.resetCran) return;
        this.resetCran = false;
        perceptrons.reset('butee', 'decalage');
        perceptrons.reset('cran', 'est-cran');
      })
      .then(() => this.restoreBackup())
      // Entretien du stockage après le chargement complet (schémas de cleservia et des perceptrons en place).
      .then(() => void this.prune())
      // Scans déjà questionnés sans données corrigées : repris en arrière-plan (le chargement n'attend pas).
      .then(() => void this.reprendreCorrections())
      // Modèle réadapté sur les scans corrigés (une fois par version, puis tous les 10 questionnaires).
      .then(() => void this.reprendreReentrainement());
    return this.loading;
  }

  private async doLoad() {
    const url = process.env.DATABASE_URL;
    if (url) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Pool } = require('pg') as { Pool: new (o: object) => PgClient };
      const external = /\.render\.com/.test(url);
      this.pg = new Pool({ connectionString: url, max: 3, ssl: external ? { rejectUnauthorized: false } : undefined });
      await this.pg.query(SCHEMA);
      const reg = await this.pg.query('SELECT weights, updates FROM shadow_model WHERE name = $1', ['reglages']);
      if (reg.rows[0]) this.reglages = sanitizeReglages({ weights: reg.rows[0].weights as number[], updates: Number(reg.rows[0].updates) });
      const sp = await this.pg.query('SELECT weights, updates FROM shadow_model WHERE name = $1', ['seuils_photo']);
      if (sp.rows[0]) this.seuilsPhotoModel = { weights: clampSeuils(sp.rows[0].weights as number[]), updates: Number(sp.rows[0].updates) || 0 };
      this.backend = 'postgres';
      const stored = reg.rows[0] ? (reg.rows[0].weights as number[]) : null;
      if (stored && !(Number(stored[3]) >= 3)) await this.recalibrateV3();
      if (stored && !(Number(stored[3]) >= 4)) await this.recalibrateV4();
      // v5 (rapport des 41 questionnaires) : creux sous-détectés (sensibilité bloquée à 0,5) et butée trop vers la tête
      // (décalage bloqué à + 8 %) → bornes élargies (0,3 et ± 15 %), sensibilité et décalage recalculés sur toute la table.
      if (stored && !(Number(stored[3]) >= 5)) {
        await this.recalibrateV3();
        await this.recalibrateV4();
      }
      // v6 : le cran de butée est maintenant cherché en deux passes (col et crochet reconnus). Le décalage global
      // (+ 12 % vers la pointe) et les perceptrons « butee/decalage » et « cran/est-cran » compensaient l'ancien
      // placement trop vers la tête : remis à zéro, ils se réapprennent sur le nouveau placement.
      if (stored && !(Number(stored[3]) >= 6)) {
        const w = this.reglages.weights;
        this.reglages = { weights: [w[0], w[1], w[2], CALIBRATION_VERSION, 0], updates: this.reglages.updates + 1 };
        await this.saveModel('recalibrage-v6', null);
        this.resetCran = true;
        console.log('[cleservia] recalibrage v6 : décalage de la butée remis à 0 (nouveau placement du cran).');
      }
      // v7 : détourage retiré (remplacé par le repérage) → ses données sont effacées de cleservia.
      if (stored && !(Number(stored[3]) >= 7)) await this.retirerDetourage();
      // v8 : outil tête retiré → ses données sont effacées de cleservia.
      if (stored && !(Number(stored[3]) >= 8)) await this.retirerOutil('tete', RETRAIT_TETE_SQL);
      // v9 : sensibilité des creux recalculée avec UN exemple par scan (les questionnaires répétés d'un même scan la
      // poussaient plusieurs fois : 0,59 → 0,84 sur un seul scan).
      if (stored && !(Number(stored[3]) >= 9)) await this.recalibrerCreuxParScan();
      await this.reprendreEchelles();
    } else {
      const path = filePath();
      try {
        this.file = JSON.parse(await fs.readFile(path, 'utf8'));
        if (this.file?.reglages) this.reglages = sanitizeReglages(this.file.reglages);
        this.forms = this.file?.forms ?? [];
        this.placementsFile = this.file?.placements ?? [];
      } catch {
        this.file = { photos: [] };
      }
      this.backend = 'fichier';
    }
    console.log(`[cleservia] base chargée (${this.backend}).`);
  }

  /** Connexion Postgres de cleservia (après load()), null en mode fichier ou mémoire. */
  db(): PgClient | null {
    return this.pg;
  }

  info() {
    return {
      backend: this.backend,
      reglages: { updates: this.reglages.updates, creuxSensibilite: this.creuxSensitivity(), reperage: this.reperageOptions(), buteeDecalage: this.buteeOffset() },
      perceptrons: perceptrons.list().map((p) => ({ outil: p.outil, nom: p.nom, role: p.role, updates: p.updates })),
    };
  }

  /**
   * Options du repérage de la clé ajustées photo par photo par les perceptrons « reperage/seuil » (seuil des contours)
   * et « ombre/sensibilite » (outil ombre / clé). Sans apprentissage : outils inchangés.
   */
  reperageOptions(photo?: number[]): ReperageOptions {
    const p = (outil: string, nom: string) => (photo && perceptrons.updates(outil, nom) ? perceptrons.predict(outil, nom, photo) : 0);
    return reperageOptions(p('reperage', 'seuil'), p('ombre', 'sensibilite'));
  }


  /** Avis sur l'ombre (outil ombre / clé) : un pas sur « ombre/sensibilite » (ombre restée → plus franc). */
  private trainOmbre(id: string, photo: number[] | undefined, v: string | undefined, e?: Ecart): string[] {
    if (!photo || (v !== 'ombre' && v !== 'rogne')) return [];
    const cible = perceptrons.predict('ombre', 'sensibilite', photo) + (v === 'ombre' ? 1 : -1) * OMBRE_STEP * m(e);
    return [perceptrons.train('ombre', 'sensibilite', photo, cible, 'questionnaire', id)];
  }

  /** Effacement unique des données d'un outil retiré (calibrage v8 et suivants). */
  private async retirerOutil(outil: string, sql: string) {
    if (!this.pg) return;
    try {
      await this.pg.query(sql);
      const w = this.reglages.weights;
      this.reglages = { weights: [w[0], 0, 0, CALIBRATION_VERSION, w[4] ?? 0], updates: this.reglages.updates + 1 };
      await this.saveModel(`retrait-${outil}`, null);
      console.log(`[cleservia] v${CALIBRATION_VERSION} : données de l'outil « ${outil} » retirées.`);
    } catch (e) {
      console.warn(`[cleservia] retrait de l'outil « ${outil} » incomplet : ${(e as Error).message}`);
    }
  }

  /** Effacement unique des données du détourage (calibrage v7). */
  private async retirerDetourage() {
    if (!this.pg) return;
    try {
      // Table des perceptrons créée par leur banque : présente avant l'effacement.
      await this.pg.query(`CREATE TABLE IF NOT EXISTS perceptrons (outil text NOT NULL, nom text NOT NULL, role text NOT NULL, entrees jsonb NOT NULL, poids jsonb NOT NULL, biais real NOT NULL DEFAULT 0, updates integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (outil, nom))`);
      await this.pg.query(RETRAIT_DETOURAGE_SQL);
      const w = this.reglages.weights;
      this.reglages = { weights: [w[0], 0, 0, CALIBRATION_VERSION, w[4] ?? 0], updates: this.reglages.updates + 1 };
      await this.saveModel('retrait-detourage', null);
      console.log('[cleservia] v7 : données du détourage retirées (perceptrons, historique, paramètres de gomme, réponses).');
    } catch (e) {
      console.warn(`[cleservia] retrait du détourage incomplet : ${(e as Error).message}`);
    }
  }

  /**
   * Recalibrage v3 sur TOUTE la table des questionnaires (scan_feedback) jointe aux photos :
   * - sensibilité des creux = exp(0,6 × moyenne de ln(détectés / réels)) sur tous les scans renseignés (justes compris) :
   *   les creux manqués de façon répétée (≈ 1 sur 2 sur les HEIC 2000 × 1500) baissent nettement le seuil ;
   * - seuils d'ombre gardés (15 % / 35 %) : ils donnent la bonne décision sur tous les avis enregistrés.
   * Tracé dans « ponderations » (source « recalibrage-v3 »).
   */
  private async recalibrateV3() {
    let sens = this.reglages.weights[0];
    let n = 0;
    if (this.pg) {
      const { rows } = await this.pg.query(
        `SELECT f.creux_reel, f.creux_detectes, f.cle_type_reel, p.creux, p.rendu
         FROM scan_feedback f LEFT JOIN photos p ON p.id = f.photo_id ORDER BY f.id`,
      );
      const logs: number[] = [];
      for (const r of rows) {
        const real = Number(r.creux_reel), det = Number(r.creux_detectes);
        if (real > 0 && det > 0) logs.push(Math.log(det / real));
      }
      if (logs.length) {
        sens = Math.max(0.3, Math.min(2, Math.exp((0.6 * logs.reduce((a, b) => a + b, 0)) / logs.length)));
        n = logs.length;
      }
    }
    const [, cov, spr] = this.reglages.weights;
    this.reglages = { weights: [r3(sens), cov, spr, 3, this.reglages.weights[4] ?? 0], updates: this.reglages.updates + 1 };
    if (this.pg) await this.saveModel('recalibrage-v3', null);
    console.log(`[cleservia] recalibrage v3 : sensibilité des creux ${r3(sens)} (${n} questionnaires).`);
  }

  /**
   * Recalibrage v9 de la sensibilité des creux : un exemple par scan (creux trouvés au premier questionnaire, creux
   * réels de la dernière réponse), sensibilité = exp(0,6 × moyenne de ln(trouvés ÷ réels)), bornée à [0,3 ; 2].
   */
  private async recalibrerCreuxParScan() {
    if (!this.pg) return;
    try {
      const { rows } = await this.pg.query(
        `SELECT (array_agg(creux_detectes ORDER BY id) FILTER (WHERE creux_detectes IS NOT NULL))[1] AS det,
                (array_agg(creux_reel ORDER BY id DESC) FILTER (WHERE creux_reel IS NOT NULL))[1] AS reel
         FROM scan_feedback GROUP BY photo_id`,
      );
      const logs = rows.map((r) => [Number(r.det), Number(r.reel)]).filter(([d, r]) => d > 0 && r > 0).map(([d, r]) => Math.log(d / r));
      const w = this.reglages.weights;
      const sens = logs.length ? Math.max(0.3, Math.min(2, Math.exp((0.6 * logs.reduce((a, b) => a + b, 0)) / logs.length))) : w[0];
      this.reglages = { weights: [r3(sens), 0, 0, CALIBRATION_VERSION, w[4] ?? 0], updates: this.reglages.updates + 1 };
      await this.saveModel('recalibrage-v9', null);
      console.log(`[cleservia] recalibrage v9 : sensibilité des creux ${r3(w[0])} → ${r3(sens)} (${logs.length} scans, un exemple par scan).`);
    } catch (e) {
      console.warn(`[cleservia] recalibrage v9 impossible : ${(e as Error).message}`);
    }
  }

  /**
   * Recalibrage v4 : décalage du cran de butée appris de toute la table des questionnaires
   * (+ 1,5 % de la longueur par « trop vers la tête », − 1,5 % par « trop vers la pointe »).
   */
  private async recalibrateV4() {
    let net = 0;
    if (this.pg) {
      const { rows } = await this.pg.query("SELECT butee, count(*)::int AS n FROM scan_feedback WHERE butee IN ('trop-tete', 'trop-pointe') GROUP BY butee");
      for (const r of rows) net += (r.butee === 'trop-tete' ? 1 : -1) * Number(r.n);
    }
    const w = this.reglages.weights;
    this.reglages = { weights: [w[0], w[1], w[2], CALIBRATION_VERSION, clampOffset(net * BUTEE_STEP)], updates: this.reglages.updates + 1 };
    if (this.pg) await this.saveModel('recalibrage-v4', null);
    console.log(`[cleservia] recalibrage v4 : décalage de la butée ${this.buteeOffset()} (bilan ${net}).`);
  }

  /** Décalage appris du cran de butée (fraction de la longueur butée → pointe ; + = vers la pointe), + perceptron « butee/decalage ». */
  buteeOffset(cle?: number[]): number {
    const g = this.reglages.weights[4] ?? 0;
    return cle ? clampOffset(g + perceptrons.predict('butee', 'decalage', cle)) : g;
  }

  /** Facteur appliqué au seuil de proéminence des creux (> 1 : moins de creux) × exp(perceptron « creux/sensibilite »). */
  creuxSensitivity(lame?: number[] | null): number {
    const g = this.reglages.weights[0];
    // Lot 10 : sensibilité apprise par forme de lame (hauteur, bout, cran, dos).
    return lame ? Math.max(0.3, Math.min(3, r3(g * Math.exp(perceptrons.predict('creux', 'sensibilite', lame))))) : g;
  }

  /**
   * Apprentissage des perceptrons des outils à partir d'un questionnaire (chaque réponse entraîne un ou deux neurones
   * avec les descripteurs de la photo enregistrés dans cleservia).
   */
  private trainPerceptrons(id: string, d: Descripteurs | null, r: ScanForm): string[] {
    if (!d) return [];
    const out: string[] = [];
    const t = (outil: string, nom: string, x: number[] | undefined, y: number) => x && out.push(perceptrons.train(outil, nom, x, y, 'questionnaire', id));
    const { cle } = d;
    // Perceptrons de reconnaissance (cible oui / non) : mêmes exemples que le réentraînement (reentrainement.ts).
    for (const e of echantillonsClasse(d, r)) t(e.outil, e.nom, e.x, e.y);
    // Perceptrons de réglage : un pas vers « un peu plus » ou « un peu moins ».
    if (cle && r.butee && r.butee !== 'ok') t('butee', 'decalage', cle, perceptrons.predict('butee', 'decalage', cle) + (r.butee === 'trop-tete' ? 1 : -1) * BUTEE_STEP * m(r.buteeEcart));
    // Pointe trop courte → glissée au-delà (+), trop longue → ramenée (−).
    if (d.bout && (r.pointe === 'courte' || r.pointe === 'longue'))
      t('pointe', 'decalage', d.bout, perceptrons.predict('pointe', 'decalage', d.bout ?? []) + (r.pointe === 'courte' ? 1 : -1) * POINTE_STEP * m(r.pointeEcart));
    const real = r.creuxReel, det = r.creuxDetectes;
    if (d.lame && typeof real === 'number' && typeof det === 'number' && real >= 0 && det >= 0) {
      const ratio = real > 0 && det > 0 ? det / real : det > real ? 1.5 : real > det ? 0.5 : 1;
      t('creux', 'sensibilite', d.lame, perceptrons.predict('creux', 'sensibilite', d.lame) + CREUX_EXPONENT * Math.log(ratio));
    }
    // Lot 11 : repères décalés vers la tête → fond glissé vers la pointe (+), et inversement ; chaque creux apprend.
    const liste = d.creuxListe ?? [];
    if (liste.length && (r.positionCreux === 'vers-tete' || r.positionCreux === 'vers-pointe')) {
      const sign = r.positionCreux === 'vers-tete' ? 1 : -1;
      for (const v of liste) {
        const x = v.slice(0, -1);
        t('reperes', 'position', x, perceptrons.predict('reperes', 'position', x) + sign * 0.1);
      }
    }
    // Profondeur réelle des creux : chaque creux mesuré entraîne les 13 perceptrons « profondeur/<outil> » (modèle
    // additif en log) vers ln(réelle ÷ mesurée) ; l'écart restant est réparti entre les outils.
    const po = d.po;
    if (po && r.profondeursReelles?.length) {
      const pred = (o: string, x: number[]) => perceptrons.predict('profondeur', o, x);
      const ecarts: number[] = [];
      po.creux.forEach((c, i) => {
        const real = r.profondeursReelles![i], mes = c.mesureMm;
        if (!(typeof real === 'number' && real > 0 && typeof mes === 'number' && mes > 0)) return;
        const xs: Record<string, number[]> = { ...po.photo, creux: c.creux, reperes: c.reperes };
        const total = PROFONDEUR_OUTILS.reduce((s, o) => s + pred(o, xs[o] ?? []), 0);
        const err = Math.log(real / mes) - total;
        ecarts.push((real / (mes * Math.exp(total)) - 1) * 100);
        for (const o of PROFONDEUR_OUTILS) perceptrons.train('profondeur', o, xs[o] ?? [], pred(o, xs[o] ?? []) + err / 4, 'profondeur-reelle', id);
      });
      if (ecarts.length) out.push(`profondeurs réelles : ${ecarts.length} creux appris (écart moyen ${(ecarts.reduce((a, b) => a + Math.abs(b), 0) / ecarts.length).toFixed(1)} %)`);
    }
    if (r.orientation) {
      // Horizontalité (dos de la lame) : pointe trop haute → rotation horaire (+), trop basse → antihoraire (−).
      const tilt = r.orientation === 'pointe-haute' ? 1 : r.orientation === 'pointe-basse' ? -1 : 0;
      if (cle && tilt) t('alignement', 'correction', cle, perceptrons.predict('alignement', 'correction', cle) + tilt * ALIGN_STEP * m(r.orientationEcart));
    }
    // Repérage : fond pris pour la clé → contours plus forts exigés (+) ; clé rognée → plus de contours (−).
    if (r.reperage === 'fond' || r.reperage === 'rogne')
      t('reperage', 'seuil', d.photo, perceptrons.predict('reperage', 'seuil', d.photo) + (r.reperage === 'fond' ? 1 : -1) * REPERAGE_STEP);
    // Outil ombre / clé.
    out.push(...this.trainOmbre(id, d.photo, r.ombre, r.ombreIntensite));
    if (d.dos && r.axe && r.axe !== 'ok') t('axe', 'decalage', d.dos, perceptrons.predict('axe', 'decalage', d.dos) + (r.axe === 'trop-bas' ? 1 : -1) * AXE_STEP * m(r.axeEcart));
    if (cle && r.echelle && r.echelle !== 'ok') {
      // Écart signalé (≈ 1 %, 3 %, 5 % et plus) → pas en log du facteur.
      const step = r.echelleEcart ? Math.log(1 + Number(r.echelleEcart) / 100) : ECHELLE_STEP;
      t('echelle', 'correction', cle, perceptrons.predict('echelle', 'correction', cle) + (r.echelle === 'trop-petite' ? step : -step));
    }
    return out;
  }

  /**
   * Questionnaire d'un scan : enregistré dans la table scan_feedback, puis chaque réponse règle les seuils :
   * - creux réels vs détectés → sensibilité de détection des creux (×1,06 si trop de creux, ×0,94 si pas assez) ;
   * - ombre restée / clé rognée → seuils du retrait d'ombre (comme l'avis du menu).
   * Les autres réponses (butée, pointe, repères, détourage, qualité, priorités, commentaire) sont gardées pour
   * l'analyse et les prochains réglages.
   */
  async form(id: string, rRecu: ScanForm) {
    await this.load();
    const effets: string[] = [];
    // Questionnaire enregistré tel quel ; seules les réponses nouvelles pour ce scan entraînent les outils.
    const { a: r, ignorees } = nouvellesReponses(rRecu, await this.reponsesDuScan(id));
    if (ignorees.length) effets.push(`déjà appris pour ce scan (non réappliqué) : ${ignorees.join(', ')}`);
    const real = r.creuxReel, det = r.creuxDetectes;
    if (typeof real === 'number' && typeof det === 'number' && real >= 0 && det >= 0 && real !== det) {
      const before = this.creuxSensitivity();
      // Correction proportionnelle à l'écart (au lieu de ±6 % fixes) : 3 creux vus sur 6 → × 0,78 ; 6 sur 5 → × 1,07.
      const ratio = real > 0 && det > 0 ? det / real : det > real ? 1.5 : 0.5;
      const after = Math.max(0.3, Math.min(2, before * Math.pow(ratio, CREUX_EXPONENT)));
      this.reglages.weights = [r3(after), this.reglages.weights[1], this.reglages.weights[2], this.reglages.weights[3], this.reglages.weights[4] ?? 0];
      this.reglages.updates++;
      effets.push(`sensibilité des creux ${before.toFixed(3)} → ${after.toFixed(3)} (${det} détectés, ${real} réels)`);
    }
    if (r.butee === 'trop-tete' || r.butee === 'trop-pointe') {
      const before = this.buteeOffset();
      const after = clampOffset(before + (r.butee === 'trop-tete' ? BUTEE_STEP : -BUTEE_STEP));
      const w = this.reglages.weights;
      this.reglages.weights = [w[0], w[1], w[2], w[3], after];
      this.reglages.updates++;
      effets.push(`cran de butée décalé ${r.butee === 'trop-tete' ? 'vers la pointe' : 'vers la tête'} (${(before * 100).toFixed(1)} % → ${(after * 100).toFixed(1)} % de la longueur)`);
    }
    effets.push(...this.trainPerceptrons(id, await perceptrons.descripteurs(id), r));
    effets.push(...(await this.adjustSeuils(id, r).catch(() => [] as string[])));
    // Lot 8 : facteur d'échelle de la référence utilisée pour ce scan (rendu.echelle.cle), corrigé par l'avis.
    if (this.pg && (r.echelle === 'trop-grande' || r.echelle === 'trop-petite')) {
      const pct = r.echelleEcart ? Number(r.echelleEcart) : 3;
      const k = r.echelle === 'trop-petite' ? 1 + pct / 100 : 1 / (1 + pct / 100);
      try {
        const { rows } = await this.pg.query(
          `UPDATE references_cles SET facteur_echelle = LEAST(1.3, GREATEST(0.77, facteur_echelle * $2)), avis_echelle = avis_echelle + 1, updated_at = now()
           WHERE reference = (SELECT rendu->'echelle'->>'cle' FROM photos WHERE id = $1) RETURNING libelle, facteur_echelle`,
          [id, k],
        );
        if (rows[0]) effets.push(`facteur d'échelle de ${rows[0].libelle} → ${Number(rows[0].facteur_echelle).toFixed(4)}`);
      } catch (e) {
        console.warn(`[cleservia] facteur d'échelle non mis à jour : ${(e as Error).message}`);
      }
    }
    if (!effets.length) effets.push('réponses enregistrées (aucun réglage à corriger)');
    const createdAt = new Date().toISOString();
    this.saving = this.saving.then(async () => {
      if (this.pg) {
        await this.pg.query(
          `INSERT INTO scan_feedback (photo_id, cle_type_reel, creux_reel, creux_detectes, ombre, butee, pointe, reperes, detourage, qualite, priorites, commentaire, reponses, effets)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [id, rRecu.cleTypeReel ?? null, rRecu.creuxReel ?? null, rRecu.creuxDetectes ?? null, rRecu.ombre ?? null, rRecu.butee ?? null, rRecu.pointe ?? null, rRecu.reperes ?? null, null, rRecu.qualite ?? null, rRecu.priorites ?? [], rRecu.commentaire ?? null, JSON.stringify(rRecu), JSON.stringify(effets)],
        );
        if (r.ombre && r.ombre !== 'sans') await this.pg.query('UPDATE photos SET feedback = $2 WHERE id = $1', [id, r.ombre]);
        await this.saveModel('questionnaire', id);
      } else if (this.file) {
        this.forms = [...this.forms, { photoId: id, createdAt, reponses: rRecu, effets }].slice(-MAX_FILE_PHOTOS);
        const p = this.file.photos.find((x) => x.id === id);
        if (p && r.ombre && r.ombre !== 'sans') p.feedback = r.ombre;
        await this.saveFile();
      }
    }).catch((e: Error) => console.warn(`[cleservia] questionnaire non enregistré : ${e.message}`));
    await this.saving;
    // Données corrigées du scan (mesures reprises avec toutes les réponses reçues pour cette photo), en base.
    const corrige = await this.corrigerScan(id).catch((e: Error) => {
      console.warn(`[cleservia] données corrigées non enregistrées : ${e.message}`);
      return null;
    });
    // Tous les 10 questionnaires : modèle réadapté sur l'ensemble des scans corrigés, en arrière-plan.
    if (++this.depuisReentrainement >= REENTRAINEMENT_TOUS_LES) void this.reentrainer('reentrainement-auto').catch(() => null);
    if (corrige) effets.push(corrige.corrections.length ? `données corrigées enregistrées — ${corrige.corrections.join(' ; ')}` : 'données du scan confirmées par le formulaire (aucune valeur à corriger)');
    return { effets, corrige, ...this.info() };
  }

  /**
   * Supprime un scan et tout ce qui le concerne dans cleservia : photo (image, rendu, données corrigées), placement,
   * questionnaires, échelle saisie, échantillons de référence ; le compteur de sa référence fabricant est décrémenté.
   * L'historique des pondérations (table immuable) est gardé. Rend le nombre de lignes effacées par table.
   */
  async supprimerScan(id: string): Promise<Record<string, number>> {
    await this.load();
    const out: Record<string, number> = {};
    if (this.pg) {
      // Une seule requête (toutes les suppressions réussissent ou aucune) : la base est un pool de connexions.
      const { rows } = await this.pg.query(
        `WITH fr AS (UPDATE fabricant_references SET scans = GREATEST(0, scans - 1), updated_at = now()
                      WHERE cle = (SELECT fab_ref FROM photos WHERE id = $1) RETURNING 1),
              q AS (DELETE FROM scan_feedback WHERE photo_id = $1 RETURNING 1),
              pl AS (DELETE FROM placements WHERE photo_id = $1 RETURNING 1),
              e AS (DELETE FROM echelles_saisies WHERE photo_id = $1 RETURNING 1),
              rp AS (DELETE FROM reference_profils WHERE photo_id = $1 RETURNING 1),
              ac AS (DELETE FROM actions_utilisateur WHERE photo_id = $1 RETURNING 1),
              ph AS (DELETE FROM photos WHERE id = $1 RETURNING 1)
         SELECT (SELECT count(*) FROM ph)::int AS photos, (SELECT count(*) FROM pl)::int AS placements,
                (SELECT count(*) FROM q)::int AS scan_feedback, (SELECT count(*) FROM e)::int AS echelles_saisies,
                (SELECT count(*) FROM rp)::int AS reference_profils, (SELECT count(*) FROM ac)::int AS actions_utilisateur, (SELECT count(*) FROM fr)::int AS fabricant_references`,
        [id],
      );
      Object.assign(out, rows[0] ?? {});
    } else if (this.file) {
      const n0 = this.file.photos.length, f0 = this.forms.length, p0 = this.placementsFile.length;
      this.file.photos = this.file.photos.filter((x) => x.id !== id);
      this.forms = this.forms.filter((f) => f.photoId !== id);
      this.placementsFile = this.placementsFile.filter((x) => x.photoId !== id);
      this.actionsFile = this.actionsFile.filter((x) => x.photoId !== id);
      Object.assign(out, { photos: n0 - this.file.photos.length, scan_feedback: f0 - this.forms.length, placements: p0 - this.placementsFile.length });
      await this.saveFile();
    }
    perceptrons.oublier(id);
    return out;
  }

  /** Enregistre une saisie ou une modification de l'utilisateur pour un scan (journal actions_utilisateur). */
  async action(id: string, type: string, details: unknown) {
    await this.load();
    if (this.pg) {
      await this.pg.query('INSERT INTO actions_utilisateur (photo_id, type, details) VALUES ($1, $2, $3::jsonb)', [id, type, JSON.stringify(details ?? null)]);
    } else {
      this.actionsFile = [...this.actionsFile, { photoId: id, created_at: new Date().toISOString(), type, details }].slice(-5000);
    }
    return { ok: true };
  }

  /** Réponses déjà reçues pour un scan (fusionnées, la plus récente l'emporte), null s'il n'y en a aucune. */
  private async reponsesDuScan(id: string): Promise<ScanForm | null> {
    try {
      const list: ScanForm[] = this.pg
        ? (await this.pg.query('SELECT reponses FROM scan_feedback WHERE photo_id = $1 AND reponses IS NOT NULL ORDER BY id', [id])).rows.map((x) => x.reponses as ScanForm)
        : this.forms.filter((f) => f.photoId === id).map((f) => f.reponses as ScanForm);
      return list.length ? fusionnerReponses(list) : null;
    } catch {
      return null;
    }
  }

  /** Dernier réentraînement (résumé) et questionnaires reçus depuis. */
  private dernierReentrainement: Reentrainement | null = null;
  private depuisReentrainement = 0;
  private reentrainementEnCours: Promise<Reentrainement | null> | null = null;

  /** Résumé du dernier réentraînement du modèle (null : jamais fait). */
  async reentrainement(): Promise<Reentrainement | null> {
    await this.load();
    return this.dernierReentrainement;
  }

  /**
   * Réadapte le modèle sur tous les scans corrigés par leur formulaire : chaque perceptron de reconnaissance est
   * réentraîné sur l'ensemble des exemples (réponses fusionnées par scan + descripteurs enregistrés au scan) et ne
   * remplace celui en service que s'il fait mieux en validation croisée ; sa taille n'augmente (modèle étendu) que si
   * cela calibre nettement mieux. Les anciens poids restent dans l'historique des pondérations. Un seul
   * réentraînement à la fois.
   */
  reentrainer(source = 'reentrainement', complet = false): Promise<Reentrainement | null> {
    this.reentrainementEnCours ??= this.doReentrainer(source, complet).finally(() => (this.reentrainementEnCours = null));
    return this.reentrainementEnCours;
  }

  /** `complet` : tout est recalculé, même les perceptrons sans nouvel exemple depuis la dernière réadaptation. */
  private async doReentrainer(source: string, complet: boolean): Promise<Reentrainement | null> {
    await this.load();
    if (!this.pg) return null;
    const t0 = Date.now();
    const { rows } = await this.pg.query(
      `SELECT f.photo_id, f.reponses, p.created_at AS scan_at, p.descripteurs
         FROM scan_feedback f JOIN photos p ON p.id = f.photo_id
        WHERE p.descripteurs IS NOT NULL ORDER BY f.created_at`,
    );
    // Un exemple par scan : réponses fusionnées (la plus récente à chaque question), daté du scan (ses descripteurs).
    const scans = new Map<string, { d: Descripteurs; r: ScanForm[]; date: string }>();
    for (const row of rows) {
      const d = row.descripteurs as Descripteurs | null;
      if (!d?.photo) continue;
      const cur = scans.get(String(row.photo_id)) ?? { d, r: [], date: '' };
      cur.r.push((row.reponses as ScanForm) ?? {});
      cur.date = new Date(row.scan_at as string).toISOString();
      scans.set(String(row.photo_id), cur);
    }
    const parCle = new Map<string, Array<{ x: number[]; y: number }>>();
    for (const s of scans.values())
      for (const e of echantillonsClasse(s.d, fusionnerReponses(s.r))) {
        const k = `${e.outil}/${e.nom}`;
        // Outil refait depuis : ses anciens avis jugeaient l'ancien outil, ils ne sont pas repris.
        if (OUTIL_REFAIT[k] && s.date < OUTIL_REFAIT[k]) continue;
        parCle.set(k, [...(parCle.get(k) ?? []), { x: e.x, y: e.y }]);
      }
    const lignes: Reentrainement['perceptrons'] = [];
    // Rend la main entre deux calculs : le serveur continue de répondre.
    const pause = () => new Promise<void>((r) => setImmediate(r));
    const dernier = !complet && this.dernierReentrainement?.version === REENTRAINEMENT_VERSION ? this.dernierReentrainement : null;
    const traiter = async (k: string, ex: Array<{ x: number[]; y: number }>, regression: boolean) => {
      const [outil, nom] = k.split('/');
      // 600 exemples les plus récents au plus (calcul borné).
      const lot = ex.slice(-600);
      const sig = empreinte(lot);
      const deja = dernier?.perceptrons.find((l) => l.cle === k);
      try {
        const def = perceptrons.def(outil, nom);
        if ((def.role === 'regression') !== regression) return;
        // Aucun nouvel exemple depuis la dernière réadaptation : rien à recalculer.
        if (deja?.empreinte === sig) {
          lignes.push({ ...deja, decision: 'garde', perteAvant: deja.perteApres, taille: perceptrons.taille(outil, nom), raison: 'aucun nouvel exemple depuis la dernière réadaptation' });
          return;
        }
        const n = perceptrons.nombreEntrees(outil, nom), actuel = perceptrons.etat(outil, nom);
        const v: VerdictModele = regression
          ? await reentrainerRegression(lot, n, actuel, [def.min ?? -Infinity, def.max ?? Infinity], pause)
          : await reentrainerPerceptron(lot, n, actuel, pause);
        // Un perceptron de réglage réadapté compte autant d'apprentissages que d'exemples (il s'applique dès 3).
        if (v.modele) perceptrons.remplacer(outil, nom, v.modele.poids, v.modele.biais, source, regression ? v.exemples : 0);
        lignes.push({ cle: k, exemples: v.exemples, decision: v.decision, perteAvant: v.perteAvant, perteApres: v.perteApres, taille: perceptrons.taille(outil, nom), raison: v.raison, empreinte: sig, mesure: regression ? 'carre' : 'log' });
      } catch (e) {
        console.warn(`[cleservia] perceptron ${k} non réadapté : ${(e as Error).message}`);
      }
      await pause();
    };
    for (const [k, ex] of parCle) await traiter(k, ex, false);
    // Échelle estimée : chaque échelle saisie sur un scan donne la bonne valeur du perceptron de son axe — log de la
    // cote réelle ÷ la cote attendue d'après les échelles des AUTRES scans (comme pour une clé jamais vue).
    const saisies = await this.echelles();
    for (const [nom, axe] of [['longueur', 'x'], ['hauteur', 'y']] as const) {
      const ex: Array<{ x: number[]; y: number }> = [];
      saisies.forEach((e, i) => {
        const mm = axe === 'x' ? e.longueurMm : e.largeurMm;
        if (!(typeof mm === 'number' && mm > 0) || !(e.longueurPx > 0) || (axe === 'y' && !(Number(e.largeurPx) > 0))) return;
        const attendu = coteAttendue(saisies.filter((_, j) => j !== i), e, axe);
        if (attendu > 0) ex.push({ x: zoomFeatures(e), y: Math.log(mm / attendu) });
      });
      if (ex.length) await traiter(`echelle-estimee/${nom}`, ex, true);
    }
    const tot = await this.pg
      .query('SELECT (SELECT count(*) FROM photos)::int AS photos, (SELECT count(DISTINCT photo_id) FROM scan_feedback)::int AS corriges')
      .then((r) => r.rows[0] as { photos: number; corriges: number })
      .catch(() => null);
    const res: Reentrainement = {
      version: REENTRAINEMENT_VERSION,
      date: new Date().toISOString(),
      scans: scans.size,
      exemples: [...parCle.values()].reduce((s, v) => s + v.length, 0),
      scansTotal: tot ? Number(tot.photos) : undefined,
      scansCorriges: tot ? Number(tot.corriges) : undefined,
      echelles: saisies.length,
      remplaces: lignes.filter((l) => l.decision !== 'garde').length,
      etendus: lignes.filter((l) => l.taille === 'etendu').length,
      dureeMs: Date.now() - t0,
      perceptrons: lignes.sort((a, b) => a.cle.localeCompare(b.cle)),
    };
    this.dernierReentrainement = res;
    this.depuisReentrainement = 0;
    await this.pg
      .query(
        `INSERT INTO shadow_model (name, weights, updates, updated_at) VALUES ('reentrainement', $1::jsonb, 1, now())
         ON CONFLICT (name) DO UPDATE SET weights = $1::jsonb, updates = shadow_model.updates + 1, updated_at = now()`,
        [JSON.stringify(res)],
      )
      .catch((e: Error) => console.warn(`[cleservia] résumé du réentraînement non enregistré : ${e.message}`));
    console.log(`[cleservia] modèle réadapté sur ${res.scans} scans corrigés (${res.exemples} exemples, ${res.echelles} échelles saisies) : ${res.remplaces} perceptrons remplacés sur ${lignes.length}, ${res.etendus} en modèle étendu, ${res.dureeMs} ms.`);
    return res;
  }

  /**
   * Au démarrage (donc à chaque déploiement) : résumé du dernier réentraînement relu, puis réentraînement complet sur
   * tous les scans enregistrés, derniers scans compris, pour que le modèle en service suive toujours les dernières
   * corrections. Un perceptron n'est remplacé que s'il fait mieux en validation croisée.
   */
  private async reprendreReentrainement() {
    if (!this.pg) return;
    try {
      const { rows } = await this.pg.query(`SELECT weights FROM shadow_model WHERE name = 'reentrainement'`);
      const r = rows[0]?.weights as Reentrainement | undefined;
      if (r?.version === REENTRAINEMENT_VERSION) this.dernierReentrainement = r;
      await this.reentrainer(r?.version === REENTRAINEMENT_VERSION ? 'reentrainement-demarrage' : 'reentrainement-initial', true);
    } catch (e) {
      console.warn(`[cleservia] réentraînement du modèle impossible : ${(e as Error).message}`);
    }
  }

  /**
   * Calcule et enregistre les données corrigées d'un scan : ses mesures (photo + placement) reprises avec les réponses
   * de tous ses questionnaires (la plus récente l'emporte). null si le scan ou ses questionnaires sont introuvables.
   */
  async corrigerScan(id: string): Promise<DonneesCorrigees | null> {
    await this.load();
    if (this.pg) {
      const [ph, pl, fb] = await Promise.all([
        this.pg.query('SELECT cle_type, creux, rendu FROM photos WHERE id = $1', [id]),
        this.pg.query('SELECT mesures FROM placements WHERE photo_id = $1', [id]),
        this.pg.query('SELECT reponses, created_at FROM scan_feedback WHERE photo_id = $1 ORDER BY created_at', [id]),
      ]);
      if (!ph.rows[0] || !fb.rows.length) return null;
      const mesure = mesuresDuScan(ph.rows[0].cle_type, ph.rows[0].creux, (ph.rows[0].rendu as Record<string, unknown>) ?? null, (pl.rows[0]?.mesures as Record<string, unknown>) ?? null);
      const dernier = fb.rows[fb.rows.length - 1].created_at;
      const c = corrigerDonnees(mesure, fusionnerReponses(fb.rows.map((r) => (r.reponses as ScanForm) ?? {})), fb.rows.length, new Date(dernier as string).toISOString());
      await this.pg.query('UPDATE photos SET corrige = $2::jsonb WHERE id = $1', [id, JSON.stringify(c)]);
      return c;
    }
    const p = this.file?.photos.find((x) => x.id === id);
    const forms = this.forms.filter((f) => f.photoId === id);
    if (!p || !forms.length) return null;
    const mesure = mesuresDuScan(null, null, p.rendu ?? null, this.placementsFile.find((x) => x.photoId === id)?.mesures ?? null);
    p.corrige = corrigerDonnees(mesure, fusionnerReponses(forms.map((f) => f.reponses)), forms.length, forms[forms.length - 1].createdAt);
    await this.saveFile();
    return p.corrige;
  }

  /**
   * Première mise en service : les scans qui ont déjà un questionnaire mais pas encore de données corrigées sont
   * repris (500 au plus par démarrage, les plus récents d'abord).
   */
  private async reprendreCorrections() {
    if (!this.pg) return;
    try {
      const { rows } = await this.pg.query(
        `SELECT p.id FROM photos p WHERE p.corrige IS NULL AND EXISTS (SELECT 1 FROM scan_feedback f WHERE f.photo_id = p.id)
          ORDER BY p.created_at DESC LIMIT 500`,
      );
      let n = 0;
      for (const r of rows) if (await this.corrigerScan(String(r.id)).catch(() => null)) n++;
      if (n) console.log(`[cleservia] données corrigées : ${n} scans déjà questionnés repris.`);
    } catch (e) {
      console.warn(`[cleservia] reprise des données corrigées impossible : ${(e as Error).message}`);
    }
  }

  /**
   * Clé taillée ou ébauche : la règle (au moins MIN_CREUX_TAILLEE = 2 creux détectés) donne le type.
   * Type et nombre de creux sont enregistrés avec la photo.
   */
  async kind(id: string, k: KindInput, info: Record<string, unknown> = {}) {
    await this.load();
    // Lot 12 : signature du type rendue avec le profil dense (creux validés, marches de l'outil à cran) ; à défaut,
    // signature tirée des statistiques. Perceptron « type/taillee » dès 5 questionnaires appris, sinon la règle.
    const d = await perceptrons.descripteurs(id);
    const tx = d?.type && d.type.length === 8 ? d.type : typeFromStats(k);
    if (!d?.type || d.type.length !== 8) perceptrons.remember(id, { type: tx });
    const p = perceptrons.updates('type', 'taillee') >= 5 ? perceptrons.predict('type', 'taillee', tx) : null;
    const kind: KeyKind = (p ?? typeRule(tx)) >= 0.5 ? 'taillee' : 'ebauche';
    this.saving = this.saving.then(async () => {
      if (this.pg) {
        // Infos accompagnant la photo (nom, origine scan / import, cotes du profil…) fusionnées dans le rendu.
        await this.pg.query(
          `INSERT INTO photos (id, cle_type, creux, rendu) VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (id) DO UPDATE SET cle_type = $2, creux = $3, rendu = COALESCE(photos.rendu, '{}'::jsonb) || $4::jsonb`,
          [id, kind, Math.round(k.creux), JSON.stringify({ ...info, cleType: kind, creux: Math.round(k.creux) })],
        );
        await this.saveModel('kind', id);
      } else if (this.file) {
        const rec = this.file.photos.find((x) => x.id === id);
        if (rec) rec.rendu = { ...rec.rendu, ...info, cleType: kind, creux: Math.round(k.creux) };
        await this.saveFile();
      }
    }).catch((e: Error) => console.warn(`[cleservia] type de clé non enregistré : ${e.message}`));
    await this.saving;
    return { kind, creux: Math.round(k.creux), probaTaillee: p === null ? null : Math.round(p * 1000) / 1000 };
  }

  /** Lot 13 : seuils du contrôle qualité du navigateur (appris par les avis « Netteté » / « Éclairage »). */
  seuilsPhoto() {
    const [nettete, sombre, reflets, bouge] = this.seuilsPhotoModel.weights;
    return { nettete, sombre, reflets, bouge, updates: this.seuilsPhotoModel.updates };
  }

  /**
   * Lot 13 : ajuste les seuils quand l'avis contredit le contrôle du navigateur fait sur cette photo
   * (rendu.qualiteNavigateur) : le seuil passe juste de l'autre côté de la valeur mesurée.
   */
  private async adjustSeuils(id: string, r: ScanForm): Promise<string[]> {
    if (!this.pg || (!r.nettete && !r.eclairage)) return [];
    const { rows } = await this.pg.query(`SELECT rendu->'qualiteNavigateur' AS q FROM photos WHERE id = $1`, [id]);
    const q = rows[0]?.q as { nettete?: number; sombre?: number; reflets?: number; anisotropie?: number; floue?: boolean; bougee?: boolean; tropSombre?: boolean; tropReflets?: boolean } | null;
    if (!q) return [];
    const w = [...this.seuilsPhotoModel.weights];
    const out: string[] = [];
    const set = (i: number, v: number, label: string) => {
      const before = w[i];
      w[i] = v;
      out.push(`seuil ${label} ${before} → ${clampSeuils(w)[i]}`);
    };
    if (typeof q.nettete === 'number') {
      if ((r.nettete === 'floue' || r.nettete === 'legere') && !q.floue) set(0, Math.max(w[0], q.nettete * 1.05), 'de netteté');
      if (r.nettete === 'nette' && q.floue) set(0, Math.min(w[0], q.nettete * 0.95), 'de netteté');
      if (r.nettete === 'nette' && q.bougee && typeof q.anisotropie === 'number') set(3, Math.max(w[3], q.anisotropie * 1.05), 'de bougé');
    }
    if (typeof q.sombre === 'number') {
      if (r.eclairage === 'sombre' && !q.tropSombre) set(1, Math.min(w[1], q.sombre * 0.95), 'de zones sombres');
      if (r.eclairage === 'bon' && q.tropSombre) set(1, Math.max(w[1], q.sombre * 1.05), 'de zones sombres');
    }
    if (typeof q.reflets === 'number') {
      if ((r.eclairage === 'reflets' || r.eclairage === 'surexpose') && !q.tropReflets) set(2, Math.min(w[2], q.reflets * 0.95), 'de reflets');
      if (r.eclairage === 'bon' && q.tropReflets) set(2, Math.max(w[2], q.reflets * 1.05), 'de reflets');
    }
    if (!out.length) return [];
    this.seuilsPhotoModel = { weights: clampSeuils(w), updates: this.seuilsPhotoModel.updates + 1 };
    const m = this.seuilsPhotoModel;
    await this.pg.query(
      `INSERT INTO shadow_model (name, weights, updates, updated_at) VALUES ('seuils_photo', $1, $2, now())
       ON CONFLICT (name) DO UPDATE SET weights = $1, updates = $2, updated_at = now()`,
      [JSON.stringify(m.weights), m.updates],
    );
    await this.pg.query('INSERT INTO ponderations (modele, poids, updates, source, photo_id) VALUES ($1, $2, $3, $4, $5)', ['seuils_photo', JSON.stringify(m.weights), m.updates, 'questionnaire', id]);
    return out;
  }

  /** Infos ajoutées au rendu d'une photo dans cleservia (ex. orientation calculée) ; sans effet hors Postgres. */
  async annotate(id: string, info: Record<string, unknown>) {
    await this.load();
    const pg = this.pg;
    if (!pg) return;
    this.saving = this.saving
      .then(() => pg.query(`UPDATE photos SET rendu = COALESCE(rendu, '{}'::jsonb) || $2::jsonb WHERE id = $1 RETURNING id`, [id, JSON.stringify(info)]))
      .then((r) => {
        // Scan pas encore inséré (photo encore en cours d'enregistrement) : infos gardées et ajoutées à l'insertion.
        if (!r.rows.length) this.renduEnAttente.set(id, { ...(this.renduEnAttente.get(id) ?? {}), ...info });
      })
      .catch((e: Error) => console.warn(`[cleservia] rendu non complété : ${e.message}`));
  }

  /** Photo traitée : enregistre paramètres + rendu. */
  async record(rec: PhotoRecord) {
    await this.load();
    await this.persist(rec);
  }

  /** Avis de l'utilisateur sur l'ombre d'une photo : « ombre » restée → seuil abaissé ; clé « rognée » → relevé. */
  async feedback(id: string, verdict: Verdict) {
    await this.load();
    // Outil ombre / clé affiné par l'avis (ombre restée / clé rognée).
    const d = await perceptrons.descripteurs(id);
    this.trainOmbre(id, d?.photo, verdict);
    this.saving = this.saving.then(async () => {
      if (this.pg) {
        await this.pg.query('UPDATE photos SET feedback = $2 WHERE id = $1', [id, verdict]);
        await this.saveModel('avis', id);
      } else if (this.file) {
        const p = this.file.photos.find((x) => x.id === id);
        if (p) p.feedback = verdict;
        await this.saveFile();
      }
    }).catch((e: Error) => console.warn(`[cleservia] avis non enregistré : ${e.message}`));
    await this.saving;
    return this.info();
  }

  /** Placement d'un scan (butée, pointe, axes, repères, creux) : table « placements » (journal, purgeable). */
  async placement(id: string, p: Placement) {
    await this.load();
    this.saving = this.saving.then(async () => {
      if (this.pg) {
        const j = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));
        await this.pg.query(
          `INSERT INTO placements (photo_id, butee, pointe, origine, axe_u, axe_n, longueur_px, angle_deg, miroir, hauteur_dents_px, cote_plat_px, creux, reperes, mesures)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           ON CONFLICT (photo_id) DO UPDATE SET created_at = now(), butee = $2, pointe = $3, origine = $4, axe_u = $5, axe_n = $6,
             longueur_px = $7, angle_deg = $8, miroir = $9, hauteur_dents_px = $10, cote_plat_px = $11, creux = $12, reperes = $13, mesures = $14`,
          [id, j(p.butee), j(p.pointe), j(p.origine), j(p.u), j(p.n), p.longueurPx ?? null, p.angleDeg ?? null, !!p.miroir, p.hauteurDentsPx ?? null, p.cotePlatPx ?? null, j(p.creux ?? []), p.reperes ?? null, j(p.mesures)],
        );
        if (++this.writes % 25 === 1) void this.prune();
      } else if (this.file) {
        this.placementsFile = [...this.placementsFile.filter((x) => x.photoId !== id), { photoId: id, createdAt: new Date().toISOString(), ...p }].slice(-MAX_FILE_PHOTOS);
        await this.saveFile();
      }
    }).catch((e: Error) => console.warn(`[cleservia] placement non enregistré : ${e.message}`));
    await this.saving;
    return { ok: true };
  }

  /** Historique des réglages (table immuable « ponderations »), plus récents d'abord. */
  async history(limit = 50) {
    await this.load();
    const n = Math.max(1, Math.min(500, Math.round(limit) || 50));
    if (!this.pg) return [];
    const { rows } = await this.pg.query('SELECT created_at, modele, poids, updates, source, photo_id FROM ponderations ORDER BY id DESC LIMIT $1', [n]);
    return rows;
  }

  /** Derniers questionnaires (table scan_feedback), plus récents d'abord. */
  async questionnaires(limit = 50) {
    await this.load();
    const n = Math.max(1, Math.min(500, Math.round(limit) || 50));
    if (!this.pg) return [...this.forms].reverse().slice(0, n);
    const { rows } = await this.pg.query(
      'SELECT id, created_at, photo_id, cle_type_reel, creux_reel, creux_detectes, ombre, butee, pointe, reperes, detourage, qualite, priorites, commentaire, effets FROM scan_feedback ORDER BY id DESC LIMIT $1',
      [n],
    );
    return rows;
  }

  /**
   * Tableau de bord du modèle : précision mesurée par les questionnaires (creux exacts, écart moyen, ombre / butée /
   * pointe / repères / détourage jugés bons) et évolution des réglages clés d'après l'historique « ponderations ».
   */
  async stats() {
    await this.load();
    const out: Record<string, unknown> = { modele: this.info() };
    if (!this.pg) return out;
    const { rows } = await this.pg.query(`SELECT
        count(*)::int AS n,
        count(*) FILTER (WHERE creux_reel IS NOT NULL AND creux_detectes IS NOT NULL)::int AS n_creux,
        count(*) FILTER (WHERE creux_reel = creux_detectes)::int AS creux_exacts,
        avg(abs(creux_reel - creux_detectes))::float AS ecart_creux,
        count(*) FILTER (WHERE ombre IS NOT NULL)::int AS n_ombre,
        count(*) FILTER (WHERE ombre IN ('ok', 'sans'))::int AS ombre_ok,
        count(*) FILTER (WHERE butee IS NOT NULL)::int AS n_butee,
        count(*) FILTER (WHERE butee = 'ok')::int AS butee_ok,
        count(*) FILTER (WHERE pointe IS NOT NULL)::int AS n_pointe,
        count(*) FILTER (WHERE pointe = 'ok')::int AS pointe_ok,
        count(*) FILTER (WHERE reperes IS NOT NULL)::int AS n_reperes,
        count(*) FILTER (WHERE reperes = 'ok')::int AS reperes_ok,
        count(*) FILTER (WHERE reponses ? 'reperage')::int AS n_reperage,
        count(*) FILTER (WHERE reponses->>'reperage' = 'ok')::int AS reperage_ok
      FROM scan_feedback`);
    out.questionnaires = rows[0];
    const series = await this.pg.query(
      `SELECT created_at, modele, poids, source FROM (SELECT * FROM ponderations ORDER BY id DESC LIMIT 300) t ORDER BY created_at`,
    );
    const pick = (model: string, i: number) =>
      series.rows.filter((r) => r.modele === model).map((r) => ({ t: r.created_at, v: Number((r.poids as number[])[i]), source: r.source }));
    out.series = {
      sensibiliteCreux: pick('reglages', 0),
      couvertureOmbre: pick('reglages', 1),
      decalageButee: pick('reglages', 4),
    };
    out.perceptrons = perceptrons.list();
    out.usage = await this.usage();
    return out;
  }

  /** Taille de la base, nombre de lignes par table et détail du stockage par paliers. */
  async usage() {
    await this.load();
    if (!this.pg) return { backend: this.backend };
    const size = await this.pg.query('SELECT pg_database_size(current_database())::bigint AS b');
    const counts: Record<string, number> = {};
    for (const t of [...LOG_TABLES, 'ponderations', 'references_cles', 'reference_profils', 'perceptrons']) {
      const { rows } = await this.pg.query(`SELECT count(*)::int AS n FROM ${t}`);
      counts[t] = Number(rows[0].n);
    }
    const st = await this.pg.query(`SELECT
        count(*) FILTER (WHERE original IS NOT NULL)::int AS originaux,
        count(*) FILTER (WHERE original IS NULL AND image IS NOT NULL)::int AS apercus,
        count(*) FILTER (WHERE original IS NULL AND image IS NULL)::int AS sans_image,
        COALESCE(sum(octet_length(original)), 0)::bigint AS o, COALESCE(sum(octet_length(image)), 0)::bigint AS i
      FROM photos`);
    const ar = await this.pg.query('SELECT COALESCE(sum(scans), 0)::int AS scans, COALESCE(sum(questionnaires), 0)::int AS q FROM cumul_jours');
    const mo = (b: unknown) => Math.round((Number(b) / 1048576) * 10) / 10;
    const r = st.rows[0];
    return {
      backend: this.backend,
      tailleMo: Math.round(Number(size.rows[0].b) / 1048576),
      maxMo: Math.round(MAX_DB_BYTES / 1048576),
      lignes: counts,
      stockage: {
        originaux: Number(r.originaux), apercus: Number(r.apercus), sansImage: Number(r.sans_image),
        originauxMo: mo(r.o), apercusMo: mo(r.i), gardeOriginaux: KEEP_ORIGINALS, gardeApercus: KEEP_PREVIEWS,
        archives: Number(ar.rows[0].scans), questionnairesArchives: Number(ar.rows[0].q),
        scansTotal: counts.photos + Number(ar.rows[0].scans),
        // Capacité estimée avant que les scans les plus anciens ne soient résumés.
        ...capaciteStockage(Math.round(MAX_DB_BYTES / 1048576), KEEP_ORIGINALS, KEEP_PREVIEWS, counts.photos),
      },
      reentrainement: this.dernierReentrainement,
    };
  }

  private pruning: Promise<void> | null = null;
  /**
   * Entretien du stockage (au démarrage puis toutes les 25 écritures) — voir les paliers en tête de fichier. Les
   * réglages (shadow_model, perceptrons) et les références ne sont jamais touchés ; l'historique des poids est allégé
   * (les KEEP_HISTORY dernières lignes par modèle, puis une par jour).
   */
  prune(): Promise<void> {
    this.pruning ??= this.doPrune().finally(() => (this.pruning = null));
    return this.pruning;
  }

  private async doPrune() {
    const pg = this.pg;
    if (!pg) return;
    try {
      // 1. Historique des poids allégé (les poids courants sont dans « perceptrons » et « shadow_model »).
      await pg.query(
        `DELETE FROM ponderations p USING (
           SELECT id, row_number() OVER (PARTITION BY modele ORDER BY id DESC) AS rn,
                  row_number() OVER (PARTITION BY modele, created_at::date ORDER BY id DESC) AS rd
             FROM ponderations) r
          WHERE p.id = r.id AND r.rn > $1 AND r.rd > 1`,
        [KEEP_HISTORY],
      );
      // 2. Photos complètes au-delà du palier 1 → aperçu compressé (15 par passe : calcul borné). L'ancienne copie
      //    réduite (JPEG 1 200 px) des scans qui ont encore leur photo complète fait doublon : retirée.
      let changed = await this.downgrade(pg, KEEP_ORIGINALS, 15);
      changed += (await pg.query('UPDATE photos SET image = NULL WHERE original IS NOT NULL AND image IS NOT NULL RETURNING id')).rows.length;
      // 3. Au-delà du palier 2 : ni image ni descripteurs (vignette et mesures gardées).
      const cold = await pg.query(
        `UPDATE photos SET image = NULL, original = NULL, descripteurs = NULL
          WHERE (image IS NOT NULL OR original IS NOT NULL OR descripteurs IS NOT NULL)
            AND id IN (SELECT id FROM photos ORDER BY created_at DESC OFFSET $1) RETURNING id`,
        [KEEP_PREVIEWS],
      );
      changed += cold.rows.length;
      if (changed) await pg.query('VACUUM photos');
      // 4. Base encore trop grosse : paliers resserrés, puis lignes les plus anciennes résumées et effacées.
      for (let pass = 0; pass < 5; pass++) {
        const { rows } = await pg.query('SELECT pg_database_size(current_database())::bigint AS b');
        if (Number(rows[0].b) <= MAX_DB_BYTES) return;
        const tight = (await this.downgrade(pg, Math.max(5, Math.round(KEEP_ORIGINALS / (pass + 2))), 40)) > 0;
        if (!tight) {
          const old = await pg.query(`SELECT id FROM photos ORDER BY created_at ASC LIMIT GREATEST(1, (SELECT (count(*) * ${PURGE_FRACTION})::int FROM photos))`);
          const ids = old.rows.map((r) => String(r.id));
          if (!ids.length) return;
          // Résumé par jour gardé pour toujours, puis lignes effacées (scan, placement, questionnaire).
          await pg.query(
            `INSERT INTO cumul_jours (jour, scans, taillees, ebauches, creux)
             SELECT created_at::date, count(*)::int, count(*) FILTER (WHERE cle_type = 'taillee')::int,
                    count(*) FILTER (WHERE cle_type = 'ebauche')::int, COALESCE(sum(creux), 0)::int
               FROM photos WHERE id = ANY($1::uuid[]) GROUP BY 1
             ON CONFLICT (jour) DO UPDATE SET scans = cumul_jours.scans + EXCLUDED.scans, taillees = cumul_jours.taillees + EXCLUDED.taillees,
               ebauches = cumul_jours.ebauches + EXCLUDED.ebauches, creux = cumul_jours.creux + EXCLUDED.creux`,
            [ids],
          );
          await pg.query(
            `INSERT INTO cumul_jours (jour, questionnaires)
             SELECT created_at::date, count(*)::int FROM scan_feedback WHERE photo_id = ANY($1::uuid[]) GROUP BY 1
             ON CONFLICT (jour) DO UPDATE SET questionnaires = cumul_jours.questionnaires + EXCLUDED.questionnaires`,
            [ids],
          );
          await pg.query('DELETE FROM photos WHERE id = ANY($1::uuid[])', [ids]);
          await pg.query('DELETE FROM placements WHERE photo_id = ANY($1::uuid[])', [ids]);
          await pg.query('DELETE FROM scan_feedback WHERE photo_id = ANY($1::uuid[])', [ids]);
          await pg.query('DELETE FROM actions_utilisateur WHERE photo_id = ANY($1::uuid[])', [ids]);
          console.log(`[cleservia] base pleine : ${ids.length} scans les plus anciens résumés (cumul_jours) puis effacés (passe ${pass + 1}).`);
        }
        for (const t of LOG_TABLES) await pg.query(`VACUUM FULL ${t}`);
      }
    } catch (e) {
      console.warn(`[cleservia] entretien du stockage impossible : ${(e as Error).message}`);
    }
  }

  /** Photos complètes au-delà des `keep` plus récentes → aperçu WebP (PREVIEW_EDGE px) ; rend le nombre de scans traités. */
  private async downgrade(pg: PgClient, keep: number, limit: number): Promise<number> {
    const { rows } = await pg.query('SELECT id FROM photos WHERE original IS NOT NULL ORDER BY created_at DESC OFFSET $1 LIMIT $2', [keep, limit]);
    let n = 0;
    for (const r of rows) {
      try {
        const o = await pg.query('SELECT original FROM photos WHERE id = $1', [r.id]);
        const preview = await compressPreview(o.rows[0]?.original as Buffer);
        await pg.query('UPDATE photos SET image = $2, original = NULL WHERE id = $1', [r.id, preview]);
        n++;
      } catch (e) {
        // Compression impossible : la photo est gardée telle quelle au palier « aperçu » (rien n'est perdu, et elle ne
        // bloque pas le palier 1) ; elle sera retirée avec les aperçus les plus anciens.
        await pg.query('UPDATE photos SET image = original, original = NULL WHERE id = $1', [r.id]).catch(() => undefined);
        console.warn(`[cleservia] aperçu impossible (${String(r.id)}) : ${(e as Error).message}`);
      }
    }
    return n;
  }

  /**
   * Sauvegarde complète des réglages (JSON) : réglages globaux, seuils photo, perceptrons entraînés et fiches de
   * référence. Tout ce que le modèle a appris tient dans ce fichier (quelques dizaines de Ko), sans aucun scan.
   */
  async exportReglages() {
    await this.load();
    const references = this.pg
      ? (await this.pg.query('SELECT reference, libelle, marque, longueur_mm, largeur_mm, creux, echantillons FROM references_cles ORDER BY reference')).rows
      : [];
    return {
      format: 'cleservia-reglages',
      version: 1,
      date: new Date().toISOString(),
      reglages: this.reglages,
      seuilsPhoto: this.seuilsPhotoModel,
      perceptrons: perceptrons.exportState(),
      references,
      // Échelles saisies : base de l'échelle estimée.
      echelles: await this.echelles(),
    };
  }

  /**
   * Restauration d'une sauvegarde (fichier CLESERVIA_SAUVEGARDE, défaut backend/data/reglages-sauvegarde.json) quand la
   * base est neuve ou moins entraînée : une base perdue ou remplacée repart avec tout ce qui avait été appris.
   */
  private async restoreBackup() {
    try {
      const paths = process.env.CLESERVIA_SAUVEGARDE
        ? [process.env.CLESERVIA_SAUVEGARDE]
        : [join(process.cwd(), 'data', 'reglages-sauvegarde.json'), join(process.cwd(), 'backend', 'data', 'reglages-sauvegarde.json')];
      let raw: string | null = null;
      for (const p of paths) raw ??= await fs.readFile(p, 'utf8').catch(() => null);
      if (!raw) return;
      const b = JSON.parse(raw) as Awaited<ReturnType<LearningStore['exportReglages']>>;
      if (b?.format !== 'cleservia-reglages') return;
      let n = 0;
      if (b.reglages && Number(b.reglages.updates) > this.reglages.updates) {
        this.reglages = sanitizeReglages(b.reglages);
        if (this.pg) await this.saveModel('restauration');
        n++;
      }
      n += perceptrons.importState(b.perceptrons);
      // Échelles saisies de la sauvegarde : reprises quand la base n'en a aucune.
      if (Array.isArray(b.echelles) && b.echelles.length && !(await this.echelles()).length) {
        for (const e of b.echelles.slice(0, 3000)) {
          if (!(Number(e?.longueurPx) > 0)) continue;
          if (this.pg)
            await this.pg.query(
              `INSERT INTO echelles_saisies (photo_id, cle_type, nb_profils, longueur_px, largeur_px, longueur_mm, largeur_mm, photo_w, photo_h)
               VALUES (gen_random_uuid(), $1, $2::int, $3::real, $4::real, $5::real, $6::real, $7::int, $8::int)`,
              [e.cleType, e.nbProfils, e.longueurPx, e.largeurPx, e.longueurMm, e.largeurMm, e.photoW, e.photoH],
            );
          else this.echellesMem.set(`sauvegarde-${this.echellesMem.size}`, e);
        }
        this.echellesCache = null;
        n++;
      }
      if (n) console.log(`[cleservia] sauvegarde du ${b.date} restaurée (${n} réglages plus entraînés que la base).`);
    } catch {
      /* pas de sauvegarde : rien à restaurer */
    }
  }

  /** Journal des derniers scans (plus récents d'abord), avec vignette, paramètres, rendu, type de clé et avis. */
  /**
   * Profondeur des creux en mm de chaque scan enregistré (dernier placement de chaque photo, le plus récent d'abord).
   * Seules les profondeurs en mm sont rendues : un scan sans échelle a une liste vide.
   */
  async depths(limit = 500): Promise<ScanDepths[]> {
    await this.load();
    // limit ≤ 0 : tous les scans enregistrés.
    const n = limit <= 0 ? null : Math.max(1, Math.round(limit) || 500);
    const out = (id: string, createdAt: string, rendu: Record<string, unknown>, cleType: unknown, m: Record<string, unknown> | null, c?: DonneesCorrigees | null): ScanDepths => {
      return {
        id,
        createdAt,
        fichier: (typeof m?.fichier === 'string' ? m.fichier : typeof rendu.fileName === 'string' ? rendu.fileName : null) as string | null,
        reference: typeof m?.reference === 'string' ? m.reference : null,
        cleType: typeof cleType === 'string' ? cleType : typeof rendu.cleType === 'string' ? (rendu.cleType as string) : null,
        // Nombre de profils (bords à dent) noté par le profil dense : 1 (haut) ou 2 (double profil) ; null si non noté.
        nbProfils: ((rendu.profil as Record<string, unknown> | undefined)?.nbProfils as 1 | 2 | undefined) ?? null,
        creux: typeof (rendu.profil as Record<string, unknown> | undefined)?.creux === 'number' ? ((rendu.profil as Record<string, unknown>).creux as number) : typeof rendu.creux === 'number' ? (rendu.creux as number) : null,
        profondeursMm: profondeursDe(m),
        corrige: c && Array.isArray(c.corrections)
          ? { cleType: c.cleType, creux: c.creux, nbProfils: c.nbProfils, marque: c.marque, profondeursMm: c.profondeursMm ?? [], corrections: c.corrections, placements: c.placements ?? [], date: c.date, questionnaires: c.questionnaires }
          : null,
      };
    };
    if (this.pg) {
      const { rows } = await this.pg.query(
        `SELECT p.id, p.created_at, p.rendu, p.cle_type, p.corrige, pl.mesures FROM photos p LEFT JOIN placements pl ON pl.photo_id = p.id
         ORDER BY p.created_at DESC${n === null ? '' : ' LIMIT $1'}`,
        n === null ? [] : [n],
      );
      return rows.map((r) => out(String(r.id), new Date(r.created_at as string).toISOString(), (r.rendu as Record<string, unknown>) ?? {}, r.cle_type, (r.mesures as Record<string, unknown>) ?? null, (r.corrige as DonneesCorrigees) ?? null));
    }
    const pl = new Map(this.placementsFile.map((x) => [x.photoId, x.mesures ?? null]));
    return [...(this.file?.photos ?? [])].reverse().slice(0, n ?? undefined).map((p) => out(p.id, p.createdAt, p.rendu ?? {}, null, pl.get(p.id) ?? null, p.corrige ?? null));
  }

  /**
   * Tout ce qui est enregistré en base pour un scan : ligne « photos » (sans les octets des images, remplacés par leur
   * taille), ligne « placements » (mesures complètes) et tous les questionnaires « scan_feedback ».
   */
  async scanDetail(id: string): Promise<{
    photo: Record<string, unknown> | null;
    placement: Record<string, unknown> | null;
    questionnaires: Array<Record<string, unknown>>;
    actions: Array<Record<string, unknown>>;
    echelle: Record<string, unknown> | null;
  }> {
    await this.load();
    if (this.pg) {
      const [ph, pl, fb, ac, ec] = await Promise.all([
        this.pg.query(
          `SELECT id, created_at, width, height, params, rendu, feedback, cle_type, creux, corrige,
                  octet_length(image) AS image_octets, octet_length(original) AS original_octets, length(thumbnail) AS vignette_caracteres
             FROM photos WHERE id = $1`,
          [id],
        ),
        this.pg.query('SELECT * FROM placements WHERE photo_id = $1', [id]),
        this.pg.query('SELECT * FROM scan_feedback WHERE photo_id = $1 ORDER BY created_at', [id]),
        this.pg.query('SELECT created_at, type, details FROM actions_utilisateur WHERE photo_id = $1 ORDER BY id', [id]).catch(() => ({ rows: [] })),
        this.pg.query('SELECT * FROM echelles_saisies WHERE photo_id = $1', [id]).catch(() => ({ rows: [] })),
      ]);
      return { photo: ph.rows[0] ?? null, placement: pl.rows[0] ?? null, questionnaires: fb.rows, actions: ac.rows, echelle: ec.rows[0] ?? null };
    }
    const photo = this.file?.photos.find((x) => x.id === id) ?? null;
    const placement = this.placementsFile.find((x) => x.photoId === id) ?? null;
    return {
      photo: photo ? ({ ...photo, thumbnail: photo.thumbnail ? `${String(photo.thumbnail).length} caractères` : null } as Record<string, unknown>) : null,
      placement: placement as Record<string, unknown> | null,
      questionnaires: this.forms.filter((f) => f.photoId === id) as unknown as Array<Record<string, unknown>>,
      actions: this.actionsFile.filter((a) => a.photoId === id).map(({ photoId: _p, ...a }) => a),
      echelle: null,
    };
  }

  /** Échelles saisies (cache, rechargé après chaque saisie) ; en mémoire sans base. */
  private echellesCache: EchelleSaisie[] | null = null;
  private echellesMem = new Map<string, EchelleSaisie>();

  /**
   * Première mise en service de l'échelle estimée : les échelles déjà saisies dans les anciens scans (placements dont
   * l'échelle vient des « distances saisies ») sont reprises une fois, quand la table est vide.
   */
  private async reprendreEchelles() {
    if (!this.pg) return;
    try {
      const { rows } = await this.pg.query('SELECT count(*)::int AS n FROM echelles_saisies');
      if (Number(rows[0]?.n) > 0) return;
      const r = await this.pg.query(
        `INSERT INTO echelles_saisies (photo_id, created_at, cle_type, longueur_px, largeur_px, longueur_mm, largeur_mm, photo_w, photo_h)
         SELECT DISTINCT ON (pl.photo_id) pl.photo_id, pl.created_at, p.cle_type, pl.longueur_px, abs(pl.hauteur_dents_px - pl.cote_plat_px),
                pl.longueur_px * (pl.mesures->>'mmPerPx')::real,
                abs(pl.hauteur_dents_px - pl.cote_plat_px) * COALESCE((pl.mesures->>'mmPerPxY')::real, (pl.mesures->>'mmPerPx')::real),
                p.width, p.height
           FROM placements pl JOIN photos p ON p.id = pl.photo_id
          WHERE pl.longueur_px > 0 AND (pl.mesures->>'mmPerPx') ~ '^[0-9.]+$' AND (pl.mesures->>'reference') LIKE 'distances saisies%'
            AND pl.longueur_px * (pl.mesures->>'mmPerPx')::real BETWEEN 12 AND 80
          ORDER BY pl.photo_id, pl.created_at DESC
         ON CONFLICT (photo_id) DO NOTHING
         RETURNING photo_id`,
      );
      if (r.rows.length) console.log(`[cleservia] échelle estimée : ${r.rows.length} échelles déjà saisies reprises des anciens scans.`);
    } catch (e) {
      console.warn(`[cleservia] reprise des échelles saisies impossible : ${(e as Error).message}`);
    }
  }

  /** Toutes les échelles saisies (les 3000 plus récentes). */
  async echelles(): Promise<EchelleSaisie[]> {
    await this.load();
    if (this.echellesCache) return this.echellesCache;
    if (this.pg) {
      try {
        const { rows } = await this.pg.query(
          'SELECT cle_type, nb_profils, longueur_px, largeur_px, longueur_mm, largeur_mm, photo_w, photo_h FROM echelles_saisies ORDER BY created_at DESC LIMIT 3000',
        );
        const n = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
        this.echellesCache = rows.map((r) => ({
          cleType: r.cle_type === 'taillee' || r.cle_type === 'ebauche' ? r.cle_type : null,
          nbProfils: n(r.nb_profils), longueurPx: Number(r.longueur_px), largeurPx: n(r.largeur_px),
          longueurMm: n(r.longueur_mm), largeurMm: n(r.largeur_mm), photoW: n(r.photo_w), photoH: n(r.photo_h),
        }));
        return this.echellesCache;
      } catch {
        /* base indisponible : échelles en mémoire */
      }
    }
    return [...this.echellesMem.values()];
  }

  /** Perceptrons d'échelle : correction appliquée à moitié, et seulement après 3 apprentissages. */
  private correctionEchelle(q: EchelleQuery) {
    const x = zoomFeatures(q);
    const de = (nom: 'longueur' | 'hauteur') => (perceptrons.updates('echelle-estimee', nom) >= 3 ? 0.5 * perceptrons.predict('echelle-estimee', nom, x) : 0);
    return { longueur: de('longueur'), hauteur: de('hauteur') };
  }

  /** Échelle estimée d'une clé (profondeurs en mm sans échelle saisie) : pondération des échelles saisies + perceptrons. */
  async echelleEstimee(q: EchelleQuery): Promise<EchelleEstimee | null> {
    return estimerEchelle(await this.echelles(), q, this.correctionEchelle(q));
  }

  /**
   * Échelle saisie par l'utilisateur sur un axe (X : butée → pointe, Y : côté plat → dent la plus haute) : enregistrée
   * (une ligne par photo, l'axe saisi est mis à jour), puis le perceptron de l'axe apprend l'écart entre la cote réelle
   * et celle qu'attendait la pondération des autres échelles. Une cote invraisemblable n'est ni gardée ni apprise.
   */
  async echelleSaisie(photoId: string, axe: 'x' | 'y', mm: number, q: EchelleQuery): Promise<{ appris: boolean; effets: string[]; estimation: EchelleEstimee | null }> {
    await this.load();
    const effets: string[] = [];
    if (!plausible(axe, mm) || !(q.longueurPx > 0) || (axe === 'y' && !(Number(q.largeurPx) > 0))) {
      return { appris: false, effets: [`cote ${axe === 'x' ? 'X' : 'Y'} de ${mm} mm hors des bornes d'une clé plate : non apprise`], estimation: await this.echelleEstimee(q) };
    }
    // Cible du perceptron : calculée avant d'ajouter cette saisie, sur les échelles des autres photos.
    const avant = await this.echelles();
    const attendu = coteAttendue(avant, q, axe);
    const nom = axe === 'x' ? 'longueur' : 'hauteur';
    const x = zoomFeatures(q);
    perceptrons.remember(photoId, { zoom: x });
    effets.push(perceptrons.train('echelle-estimee', nom, x, Math.log(mm / attendu), 'echelle-saisie', photoId));
    const col = axe === 'x' ? 'longueur_mm' : 'largeur_mm';
    let ecrit = false;
    if (this.pg) {
      try {
        await this.pg.query(
          `INSERT INTO echelles_saisies (photo_id, cle_type, nb_profils, longueur_px, largeur_px, ${col}, photo_w, photo_h)
           VALUES ($1, $2, $3::int, $4::real, $5::real, $6::real, $7::int, $8::int)
           ON CONFLICT (photo_id) DO UPDATE SET cle_type = COALESCE(EXCLUDED.cle_type, echelles_saisies.cle_type),
             nb_profils = COALESCE(EXCLUDED.nb_profils, echelles_saisies.nb_profils), longueur_px = EXCLUDED.longueur_px,
             largeur_px = COALESCE(EXCLUDED.largeur_px, echelles_saisies.largeur_px), ${col} = EXCLUDED.${col},
             photo_w = COALESCE(EXCLUDED.photo_w, echelles_saisies.photo_w), photo_h = COALESCE(EXCLUDED.photo_h, echelles_saisies.photo_h)`,
          [photoId, q.cleType, q.nbProfils, q.longueurPx, q.largeurPx, mm, q.photoW, q.photoH],
        );
        ecrit = true;
      } catch (e) {
        console.warn(`[cleservia] échelle saisie non enregistrée : ${(e as Error).message}`);
      }
    }
    if (!ecrit) {
      const prev = this.echellesMem.get(photoId);
      this.echellesMem.set(photoId, { longueurMm: null, largeurMm: null, ...prev, ...q, [axe === 'x' ? 'longueurMm' : 'largeurMm']: mm });
      if (this.echellesMem.size > 3000) this.echellesMem.delete(this.echellesMem.keys().next().value as string);
    }
    this.echellesCache = null;
    const total = (await this.echelles()).length;
    effets.unshift(`échelle ${axe === 'x' ? 'X' : 'Y'} de ${mm} mm enregistrée (attendu ${attendu.toFixed(1)} mm) — ${total} échelle${total > 1 ? 's' : ''} saisie${total > 1 ? 's' : ''}`);
    return { appris: true, effets, estimation: await this.echelleEstimee(q) };
  }

  /** Nombre de lignes de chaque table de la base cleservia. */
  async tableCounts(): Promise<Record<string, number>> {
    await this.load();
    if (!this.pg) return { photos: this.file?.photos.length ?? 0, placements: this.placementsFile.length, scan_feedback: this.forms.length };
    const tables = ['photos', 'placements', 'scan_feedback', 'ponderations', 'perceptrons', 'references_cles', 'reference_profils', 'shadow_model'];
    const { rows } = await this.pg.query(
      `SELECT t, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I', t), false, true, '')))[1]::text::int AS n
         FROM unnest($1::text[]) AS t WHERE to_regclass(t) IS NOT NULL`,
      [tables],
    );
    return Object.fromEntries(rows.map((r) => [String(r.t), Number(r.n)]));
  }

  /**
   * Scan enregistré dans cleservia dès l'envoi : photo complète (JPEG de la version courante), dimensions et nom.
   * Réécrit à chaque nouvelle version (rotation, alignement, mise à l'échelle).
   */
  /** Infos de rendu arrivées avant l'insertion du scan (annotate) : ajoutées dès que le scan est enregistré. */
  private renduEnAttente = new Map<string, Record<string, unknown>>();

  async saveScan(id: string, jpeg: Buffer, width: number, height: number, info: Record<string, unknown> = {}) {
    await this.load();
    if (!this.pg) return;
    const attente = this.renduEnAttente.get(id);
    if (attente) {
      this.renduEnAttente.delete(id);
      info = { ...attente, ...info };
    }
    this.saving = this.saving
      .then(async () => {
        await this.pg!.query(
          `INSERT INTO photos (id, width, height, original, rendu) VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (id) DO UPDATE SET width = $2, height = $3, original = $4, rendu = COALESCE(photos.rendu, '{}'::jsonb) || $5::jsonb`,
          [id, width, height, jpeg, JSON.stringify(info)],
        );
      })
      .catch((e: Error) => console.warn(`[cleservia] scan non enregistré : ${e.message}`));
    await this.saving;
  }

  /** Photo complète d'un scan (sinon la photo réduite), pour le recharger en mémoire ; null si inconnue. */
  async scanImage(id: string): Promise<{ jpeg: Buffer; version: number } | null> {
    await this.load();
    if (!this.pg) return null;
    const { rows } = await this.pg.query(`SELECT COALESCE(original, image) AS img, rendu->>'version' AS version FROM photos WHERE id = $1`, [id]);
    const img = rows[0]?.img as Buffer | undefined;
    return img ? { jpeg: img, version: Number(rows[0].version) || 1 } : null;
  }

  /** Photo réduite d'un scan (JPEG), null si absente ou hors Postgres. */
  async photoImage(id: string): Promise<Buffer | null> {
    await this.load();
    if (!this.pg) return null;
    const { rows } = await this.pg.query('SELECT COALESCE(image, original) AS image FROM photos WHERE id = $1', [id]);
    return (rows[0]?.image as Buffer) ?? null;
  }

  async recent(limit = 20): Promise<PhotoRecord[]> {
    await this.load();
    const n = Math.max(1, Math.min(100, Math.round(limit) || 20));
    if (this.pg) {
      const { rows } = await this.pg.query(
        'SELECT id, created_at, width, height, params, rendu, thumbnail, feedback, cle_type, creux FROM photos ORDER BY created_at DESC LIMIT $1',
        [n],
      );
      return rows.map((r) => ({
        id: String(r.id),
        createdAt: new Date(r.created_at as string).toISOString(),
        width: Number(r.width) || 0,
        height: Number(r.height) || 0,
        params: (r.params as Record<string, unknown>) ?? {},
        rendu: { ...((r.rendu as Record<string, unknown>) ?? {}), ...(r.cle_type ? { cleType: r.cle_type, creux: r.creux } : {}) },
        thumbnail: (r.thumbnail as string) ?? undefined,
        feedback: (r.feedback as Verdict) ?? undefined,
      }));
    }
    return [...(this.file?.photos ?? [])].reverse().slice(0, n);
  }

  private persist(rec: PhotoRecord) {
    this.saving = this.saving.then(async () => {
      if (this.pg) {
        await this.pg.query(
          // Rendu fusionné (le type de clé et le nombre de creux peuvent arriver avant la fin du détourage) ; photo gardée.
          `INSERT INTO photos (id, width, height, params, rendu, thumbnail, image) VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (id) DO UPDATE SET width = $2, height = $3, params = $4, rendu = COALESCE(photos.rendu, '{}'::jsonb) || $5::jsonb,
             thumbnail = $6, image = COALESCE($7, photos.image)`,
          [rec.id, rec.width, rec.height, JSON.stringify(rec.params), JSON.stringify(rec.rendu), rec.thumbnail ?? null, rec.image ?? null],
        );
        await this.saveModel('scan', rec.id);
      } else if (this.file) {
        const { image: _image, ...light } = rec; // la photo n'est gardée qu'en Postgres
        const prev = this.file.photos.find((p) => p.id === rec.id);
        const merged = { ...light, rendu: { ...(prev?.rendu ?? {}), ...light.rendu } };
        this.file.photos = [...this.file.photos.filter((p) => p.id !== rec.id), merged].slice(-MAX_FILE_PHOTOS);
        await this.saveFile();
      }
    }).catch((e: Error) => console.warn(`[cleservia] photo non enregistrée : ${e.message}`));
    return this.saving;
  }

  private async saveModel(source = 'scan', photoId: string | null = null) {
    // Historique immuable : une ligne quand les réglages ont changé depuis la dernière écriture.
    for (const [name, m] of [['reglages', this.reglages]] as const) {
      if ((this.logged[name] ?? -1) === m.updates) continue;
      await this.pg!.query('INSERT INTO ponderations (modele, poids, updates, source, photo_id) VALUES ($1, $2, $3, $4, $5)', [
        name,
        JSON.stringify(m.weights),
        m.updates,
        source,
        photoId,
      ]);
      this.logged[name] = m.updates;
    }
    if (++this.writes % 25 === 1) void this.prune();
    await this.pg!.query(
      `INSERT INTO shadow_model (name, weights, updates, updated_at) VALUES ('reglages', $1, $2, now())
       ON CONFLICT (name) DO UPDATE SET weights = $1, updates = $2, updated_at = now()`,
      [JSON.stringify(this.reglages.weights), this.reglages.updates],
    );
  }

  private async saveFile() {
    this.file!.reglages = this.reglages;
    this.file!.forms = this.forms;
    this.file!.placements = this.placementsFile;
    const path = filePath();
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, JSON.stringify(this.file));
  }
}

function sanitizeReglages(m: Model): Model {
  const w = Array.isArray(m.weights) ? m.weights.map(Number) : [];
  const at = (i: number, lo: number, hi: number) => (Number.isFinite(w[i]) ? Math.max(lo, Math.min(hi, w[i])) : REGLAGES_PRIOR[i]);
  return { weights: [at(0, 0.3, 2), at(1, 0, 0), at(2, 0, 0), Number.isFinite(w[3]) ? w[3] : 0, Number.isFinite(w[4]) ? clampOffset(w[4]) : 0], updates: Number.isFinite(m.updates) ? m.updates : 0 };
}
const r3 = (v: number) => Math.round(v * 1000) / 1000;
/** Décalage de butée borné à ± 8 % de la longueur. */
/** Décalage de butée borné à ± 15 % de la longueur (rapport des scans : ± 8 % était atteint, butée encore trop vers la tête). */
const clampOffset = (v: number) => Math.max(-0.15, Math.min(0.15, r3(v)));

const filePath = () => process.env.CLESERVIA_FILE || join(process.cwd(), 'data', 'cleservia.json');

/** Base « cleservia » partagée par tout le serveur. */
export const learning = new LearningStore();

/** Aperçu compressé d'une photo (WebP, PREVIEW_EDGE px au plus) ; sharp chargé à la demande. */
export async function compressPreview(photo: Buffer): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  return sharp(photo).resize({ width: PREVIEW_EDGE, height: PREVIEW_EDGE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 62, effort: 3 }).toBuffer();
}

/** Type MIME d'une image enregistrée (WebP ou JPEG) d'après ses premiers octets. */
export const imageMime = (b: Buffer) => (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : 'image/jpeg');
