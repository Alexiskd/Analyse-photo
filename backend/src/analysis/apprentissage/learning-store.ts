/**
 * Base d'apprentissage « cleservia » : poids du perceptron d'ombre, poids du perceptron « clé taillée / ébauche » et,
 * pour chaque photo envoyée, ses paramètres (taille, caractéristiques de l'ombre, poids utilisés) et son rendu (bande
 * retirée, vignette du détourage, type de clé, nombre de creux, avis).
 *
 * Postgres Render si DATABASE_URL est défini (base « cleservia »), sinon un fichier JSON local
 * (CLESERVIA_FILE, défaut data/cleservia.json). Le modèle est chargé au démarrage et sauvegardé après chaque photo :
 * il s'améliore à chaque nouvelle image, même après un redéploiement.
 */
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { SHADOW_OPTIONS, SHADOW_PRIOR, ShadowOptions } from '../detourage/shadow-cut';

export type Verdict = 'ok' | 'ombre' | 'rogne';
export type KeyKind = 'taillee' | 'ebauche';

/** Caractéristiques « clé taillée / ébauche » (profil dense) et poids de départ du perceptron logistique. */
export const KIND_FEATURES = ['biais', 'creux (÷ 10)', 'creux le plus profond / hauteur de lame', 'surface retirée (%)', 'écart-type des profondeurs / hauteur de lame'];
export const KIND_PRIOR = [-3, 20, 6, 0.2, 2];
/**
 * Seuil « clé taillée » : au moins 2 creux. Sur certaines ébauches le cran de butée (mal placé) ressort comme un creux :
 * 1 creux ou moins = ébauche.
 */
export const MIN_CREUX_TAILLEE = 2;

/** Réponses du questionnaire rempli par l'utilisateur après un scan. */
export interface ScanForm {
  /** Type réel de la clé (vérité terrain pour le perceptron « taille »). */
  cleTypeReel?: KeyKind | 'inconnu';
  /** Nombre réel de creux (règle la sensibilité de détection des creux). */
  creuxReel?: number | null;
  /** Creux détectés par l'app au moment du scan. */
  creuxDetectes?: number | null;
  ombre?: Verdict | 'sans';
  butee?: 'ok' | 'trop-tete' | 'trop-pointe';
  pointe?: 'ok' | 'mal';
  reperes?: 'ok' | 'faux' | 'manquants';
  detourage?: 'ok' | 'mauvais';
  qualite?: 'bonne' | 'floue' | 'sombre' | 'reflets';
  /** Éléments à optimiser en priorité (cases cochées). */
  priorites?: string[];
  commentaire?: string;
}

/** Version du calibrage (stockée en [3] des réglages) : un calibrage plus récent est rejoué au démarrage. */
export const CALIBRATION_VERSION = 4;
/** Pas de correction de la butée par avis (fraction de la longueur butée → pointe). */
const BUTEE_STEP = 0.015;
/** Exposant de la correction de sensibilité : sens × (détectés / réels)^k. */
const CREUX_EXPONENT = 0.35;

/**
 * Réglages appris des questionnaires et avis : [0] sensibilité des creux (× seuil de proéminence), [1] couverture
 * minimale d'une bande d'ombre, [2] irrégularité maximale (écart interquartile / médiane) d'une bande d'ombre,
 * [3] version du calibrage, [4] décalage appris du cran de butée (fraction de la longueur butée → pointe, + vers la pointe).
 */
export const REGLAGES_PRIOR = [1, SHADOW_OPTIONS.minCoverage, SHADOW_OPTIONS.maxSpread, CALIBRATION_VERSION, 0];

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
-- Aucune requête ne cherche les questionnaires par photo : index retiré (PgHero : jamais utilisé).
DROP INDEX IF EXISTS scan_feedback_photo;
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
CREATE INDEX IF NOT EXISTS reference_profils_ref ON reference_profils (reference);`;

/**
 * Tables de journal purgées quand la base est pleine (les plus anciennes lignes d'abord). La table « ponderations »
 * (historique des poids), « shadow_model » (poids courants) et les références (« references_cles »,
 * « reference_profils ») ne sont JAMAIS purgées.
 */
const LOG_TABLES = ['photos', 'scan_feedback', 'placements'] as const;
/** Taille max de la base avant purge (Mo) ; la base Render gratuite fait 1 Go. */
const MAX_DB_BYTES = Math.max(50, Number(process.env.CLESERVIA_MAX_MB) || 900) * 1024 * 1024;
/** Part des lignes les plus anciennes retirée à chaque passe de purge. */
const PURGE_FRACTION = 0.1;

/** Placement d'un scan : butée, pointe, axes, repères « dent la plus haute » / « côté plat » et creux. */
/** Profondeurs des creux d'un scan, en mm (ordre butée → pointe ; null pour un creux sans échelle). */
export interface ScanDepths {
  id: string;
  createdAt: string;
  fichier: string | null;
  reference: string | null;
  cleType: string | null;
  profondeursMm: Array<number | null>;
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

/** Pas d'apprentissage d'un avis utilisateur sur le biais (seuil de coupe). */
const FEEDBACK_STEP = 0.15;
const MAX_FILE_PHOTOS = 500;

class LearningStore {
  private model: Model = { weights: [...SHADOW_PRIOR], updates: 0 };
  private kindModel: Model = { weights: [...KIND_PRIOR], updates: 0 };
  private reglages: Model = { weights: [...REGLAGES_PRIOR], updates: 0 };
  /** Mises à jour déjà écrites dans l'historique « ponderations », par modèle. */
  private logged: Record<string, number> = {};
  private writes = 0;
  private placementsFile: Array<{ photoId: string; createdAt: string } & Placement> = [];
  private forms: Array<{ photoId: string; createdAt: string; reponses: ScanForm; effets: string[] }> = [];
  private pg: PgClient | null = null;
  private file: { model: Model; kindModel?: Model; reglages?: Model; forms?: LearningStore['forms']; placements?: LearningStore['placementsFile']; photos: PhotoRecord[] } | null = null;
  private loading: Promise<void> | null = null;
  private saving = Promise.resolve();
  backend: 'postgres' | 'fichier' | 'mémoire' = 'mémoire';

  /** Chargement unique (connexion, schéma, poids). Une base injoignable ne bloque jamais le détourage. */
  load(): Promise<void> {
    this.loading ??= this.doLoad().catch((e: Error) => {
      console.warn(`[cleservia] base indisponible (${e.message}) : modèle en mémoire.`);
      this.pg = null;
      this.backend = 'mémoire';
    });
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
      const { rows } = await this.pg.query('SELECT weights, updates FROM shadow_model WHERE name = $1', ['ombre']);
      if (rows[0]) this.model = sanitize({ weights: rows[0].weights as number[], updates: Number(rows[0].updates) });
      const kind = await this.pg.query('SELECT weights, updates FROM shadow_model WHERE name = $1', ['taille']);
      if (kind.rows[0]) this.kindModel = sanitize({ weights: kind.rows[0].weights as number[], updates: Number(kind.rows[0].updates) }, KIND_PRIOR);
      const reg = await this.pg.query('SELECT weights, updates FROM shadow_model WHERE name = $1', ['reglages']);
      if (reg.rows[0]) this.reglages = sanitizeReglages({ weights: reg.rows[0].weights as number[], updates: Number(reg.rows[0].updates) });
      this.backend = 'postgres';
      // Réglages d'avant la v2 (une seule valeur) : recalibrage du modèle d'ombre sur les avis enregistrés.
      const stored = reg.rows[0] ? (reg.rows[0].weights as number[]) : null;
      if (stored && stored.length < 3) await this.recalibrate();
      if (stored && !(Number(stored[3]) >= 3)) await this.recalibrateV3();
      if (stored && !(Number(stored[3]) >= 4)) await this.recalibrateV4();
      void this.prune();
    } else {
      const path = filePath();
      try {
        this.file = JSON.parse(await fs.readFile(path, 'utf8'));
        if (this.file?.model) this.model = sanitize(this.file.model);
        if (this.file?.kindModel) this.kindModel = sanitize(this.file.kindModel, KIND_PRIOR);
        if (this.file?.reglages) this.reglages = sanitizeReglages(this.file.reglages);
        this.forms = this.file?.forms ?? [];
        this.placementsFile = this.file?.placements ?? [];
      } catch {
        this.file = { model: this.model, photos: [] };
      }
      this.backend = 'fichier';
    }
    console.log(`[cleservia] modèle d'ombre chargé (${this.backend}, ${this.model.updates} mises à jour).`);
  }

  /** Connexion Postgres de cleservia (après load()), null en mode fichier ou mémoire. */
  db(): PgClient | null {
    return this.pg;
  }

  weights(): number[] {
    return [...this.model.weights];
  }

  info() {
    return {
      backend: this.backend,
      updates: this.model.updates,
      weights: this.weights(),
      taille: { updates: this.kindModel.updates, weights: [...this.kindModel.weights] },
      reglages: { updates: this.reglages.updates, creuxSensibilite: this.creuxSensitivity(), ombre: this.shadowOptions(), buteeDecalage: this.buteeOffset() },
    };
  }

  /** Seuils de décision du retrait d'ombre (réglés par les avis). */
  shadowOptions(): ShadowOptions {
    return { minCoverage: this.reglages.weights[1], maxSpread: this.reglages.weights[2] };
  }

  /**
   * Avis sur l'ombre → modèle d'ombre ET seuils : « ombre restée » abaisse le seuil de coupe (biais + 0,15) et la
   * couverture exigée (× 0,9) ; « clé rognée » relève le seuil (biais − 0,15), exige une bande plus régulière (× 0,9)
   * et plus présente (× 1,1).
   */
  private applyShadowVerdict(v: 'ombre' | 'rogne') {
    this.model.weights[0] = clamp(this.model.weights[0] + (v === 'ombre' ? FEEDBACK_STEP : -FEEDBACK_STEP));
    this.model.updates++;
    const [sens, cov, spr] = this.reglages.weights;
    this.reglages.weights = v === 'ombre'
      ? [sens, Math.max(0.05, r3(cov * 0.9)), spr, this.reglages.weights[3], this.reglages.weights[4] ?? 0]
      : [sens, Math.min(0.8, r3(cov * 1.1)), Math.max(0.15, r3(spr * 0.9)), this.reglages.weights[3], this.reglages.weights[4] ?? 0];
    this.reglages.updates++;
  }

  /**
   * Recalibrage (v2) : le modèle d'ombre avait dérivé vers « ne jamais couper » (apprentissage sur les côtés sans
   * consensus). Ses poids reviennent aux valeurs de départ, biais décalé par le bilan des avis enregistrés
   * (+ 0,15 par « ombre restée », − 0,15 par « clé rognée ») ; seuils recalibrés (couverture 15 %, régularité 35 %).
   * Tracé dans l'historique « ponderations » (source « recalibrage »).
   */
  private async recalibrate() {
    let net = 0;
    if (this.pg) {
      const { rows } = await this.pg.query("SELECT feedback, count(*)::int AS n FROM photos WHERE feedback IN ('ombre', 'rogne') GROUP BY feedback");
      for (const r of rows) net += (r.feedback === 'ombre' ? 1 : -1) * Number(r.n);
    }
    this.model = { weights: SHADOW_PRIOR.map((w, i) => (i === 0 ? clamp(w + net * FEEDBACK_STEP) : w)), updates: this.model.updates + 1 };
    this.reglages = { weights: [this.reglages.weights[0], SHADOW_OPTIONS.minCoverage, SHADOW_OPTIONS.maxSpread, this.reglages.weights[3] ?? 0, this.reglages.weights[4] ?? 0], updates: this.reglages.updates + 1 };
    if (this.pg) await this.saveModel('recalibrage', null);
    console.log(`[cleservia] recalibrage v2 du modèle d'ombre (bilan des avis : ${net >= 0 ? '+' : ''}${net}).`);
  }

  /**
   * Recalibrage v3 sur TOUTE la table des questionnaires (scan_feedback) jointe aux photos :
   * - sensibilité des creux = exp(0,6 × moyenne de ln(détectés / réels)) sur tous les scans renseignés (justes compris) :
   *   les creux manqués de façon répétée (≈ 1 sur 2 sur les HEIC 2000 × 1500) baissent nettement le seuil ;
   * - perceptron « taille » : 5 passes d'apprentissage supervisé (pas 0,1) sur les types réels déclarés ;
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
        sens = Math.max(0.5, Math.min(2, Math.exp((0.6 * logs.reduce((a, b) => a + b, 0)) / logs.length)));
        n = logs.length;
      }
      // Perceptron « taille » : apprentissage supervisé sur les types réels (caractéristiques du rendu de la photo).
      const samples = rows
        .filter((r) => (r.cle_type_reel === 'taillee' || r.cle_type_reel === 'ebauche') && r.rendu)
        .map((r) => {
          const x = r.rendu as Record<string, unknown>;
          const k: KindInput = {
            creux: Number(r.creux ?? x.creux) || 0,
            depthMax: Number(x.profondeurMax) || 0,
            depthStd: 0,
            nominal: Number(x.hauteurLame) || 0,
            removedPercent: Number(x.surfaceRetireePct) || 0,
          };
          return { f: kindFeatures(k), y: r.cle_type_reel === 'taillee' ? 1 : 0 };
        });
      for (let epoch = 0; epoch < 5 && samples.length; epoch++) {
        for (const { f, y } of samples) {
          const p = 1 / (1 + Math.exp(-f.reduce((s, v, i) => s + v * this.kindModel.weights[i], 0)));
          this.kindModel.weights = this.kindModel.weights.map((w, i) => clamp(w + 0.1 * (y - p) * f[i], 20));
        }
      }
      if (samples.length) this.kindModel.updates++;
    }
    const [, cov, spr] = this.reglages.weights;
    this.reglages = { weights: [r3(sens), cov, spr, 3, this.reglages.weights[4] ?? 0], updates: this.reglages.updates + 1 };
    if (this.pg) await this.saveModel('recalibrage-v3', null);
    console.log(`[cleservia] recalibrage v3 : sensibilité des creux ${r3(sens)} (${n} questionnaires).`);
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

  /** Décalage appris du cran de butée (fraction de la longueur butée → pointe ; + = vers la pointe). */
  buteeOffset(): number {
    return this.reglages.weights[4] ?? 0;
  }

  /** Facteur appliqué au seuil de proéminence des creux (> 1 : moins de creux détectés ; < 1 : plus). */
  creuxSensitivity(): number {
    return this.reglages.weights[0];
  }

  /**
   * Questionnaire d'un scan : enregistré dans la table scan_feedback, puis chaque réponse règle le modèle :
   * - type réel → apprentissage SUPERVISÉ du perceptron « taille » (pas 0,3, plus fort que la règle des 2 creux) ;
   * - creux réels vs détectés → sensibilité de détection des creux (×1,06 si trop de creux, ×0,94 si pas assez) ;
   * - ombre restée / clé rognée → seuil du perceptron d'ombre (comme l'avis du menu).
   * Les autres réponses (butée, pointe, repères, détourage, qualité, priorités, commentaire) sont gardées pour
   * l'analyse et les prochains réglages.
   */
  async form(id: string, r: ScanForm, k?: KindInput) {
    await this.load();
    const effets: string[] = [];
    if ((r.cleTypeReel === 'taillee' || r.cleTypeReel === 'ebauche') && k) {
      const f = kindFeatures(k);
      const y = r.cleTypeReel === 'taillee' ? 1 : 0;
      const p = 1 / (1 + Math.exp(-f.reduce((s, x, i) => s + x * this.kindModel.weights[i], 0)));
      this.kindModel.weights = this.kindModel.weights.map((w, i) => clamp(w + 0.3 * (y - p) * f[i], 20));
      this.kindModel.updates++;
      effets.push(`perceptron « taille » corrigé vers « ${r.cleTypeReel === 'taillee' ? 'clé taillée' : 'ébauche'} » (prédiction ${Math.round(p * 100)} % taillée)`);
    }
    const real = r.creuxReel, det = r.creuxDetectes;
    if (typeof real === 'number' && typeof det === 'number' && real >= 0 && det >= 0 && real !== det) {
      const before = this.creuxSensitivity();
      // Correction proportionnelle à l'écart (au lieu de ±6 % fixes) : 3 creux vus sur 6 → × 0,78 ; 6 sur 5 → × 1,07.
      const ratio = real > 0 && det > 0 ? det / real : det > real ? 1.5 : 0.5;
      const after = Math.max(0.5, Math.min(2, before * Math.pow(ratio, CREUX_EXPONENT)));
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
    if (r.ombre === 'ombre' || r.ombre === 'rogne') {
      this.applyShadowVerdict(r.ombre);
      effets.push(r.ombre === 'ombre' ? 'retrait d’ombre plus franc' : 'retrait d’ombre plus prudent');
    }
    if (!effets.length) effets.push('réponses enregistrées (aucun réglage à corriger)');
    const createdAt = new Date().toISOString();
    this.saving = this.saving.then(async () => {
      if (this.pg) {
        await this.pg.query(
          `INSERT INTO scan_feedback (photo_id, cle_type_reel, creux_reel, creux_detectes, ombre, butee, pointe, reperes, detourage, qualite, priorites, commentaire, reponses, effets)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [id, r.cleTypeReel ?? null, real ?? null, det ?? null, r.ombre ?? null, r.butee ?? null, r.pointe ?? null, r.reperes ?? null, r.detourage ?? null, r.qualite ?? null, r.priorites ?? [], r.commentaire ?? null, JSON.stringify(r), JSON.stringify(effets)],
        );
        if (r.ombre && r.ombre !== 'sans') await this.pg.query('UPDATE photos SET feedback = $2 WHERE id = $1', [id, r.ombre]);
        await this.saveModel('questionnaire', id);
      } else if (this.file) {
        this.forms = [...this.forms, { photoId: id, createdAt, reponses: r, effets }].slice(-MAX_FILE_PHOTOS);
        const p = this.file.photos.find((x) => x.id === id);
        if (p && r.ombre && r.ombre !== 'sans') p.feedback = r.ombre;
        await this.saveFile();
      }
    }).catch((e: Error) => console.warn(`[cleservia] questionnaire non enregistré : ${e.message}`));
    await this.saving;
    return { effets, ...this.info() };
  }

  /**
   * Ébauches connues sans creux (catalogue importé) : chaque ébauche est un exemple « ébauche » à 0 creux pour le
   * perceptron « taille » (pondération de cleservia). Une ligne par modèle dans ponderations (source donnée).
   */
  async learnBlanks(count: number, source: string) {
    await this.load();
    const f = kindFeatures({ creux: 0, depthMax: 0, depthStd: 0, nominal: 1, removedPercent: 0 });
    for (let k = 0; k < count; k++) {
      const p = 1 / (1 + Math.exp(-f.reduce((s, x, i) => s + x * this.kindModel.weights[i], 0)));
      this.kindModel.weights = this.kindModel.weights.map((w, i) => clamp(w + 0.1 * (0 - p) * f[i], 20));
      this.kindModel.updates++;
    }
    this.saving = this.saving.then(async () => {
      if (this.pg) await this.saveModel(source);
      else if (this.file) await this.saveFile();
    }).catch((e: Error) => console.warn(`[cleservia] ébauches du catalogue non apprises : ${e.message}`));
    await this.saving;
    return { updates: this.kindModel.updates, weights: [...this.kindModel.weights] };
  }

  /**
   * Clé taillée ou ébauche : la règle (au moins MIN_CREUX_TAILLEE = 2 creux détectés) donne le type et sert d'étiquette ; le perceptron
   * logistique « taille » (nouveaux poids de cleservia) prédit le même type à partir du profil dense, puis apprend
   * de l'écart (descente de gradient, pas 0,1). Type et nombre de creux sont enregistrés avec la photo.
   */
  async kind(id: string, k: KindInput, info: Record<string, unknown> = {}) {
    await this.load();
    const f = kindFeatures(k);
    const kind: KeyKind = k.creux >= MIN_CREUX_TAILLEE ? 'taillee' : 'ebauche';
    const p = 1 / (1 + Math.exp(-f.reduce((s, x, i) => s + x * this.kindModel.weights[i], 0)));
    const y = kind === 'taillee' ? 1 : 0;
    this.kindModel.weights = this.kindModel.weights.map((w, i) => clamp(w + 0.1 * (y - p) * f[i], 20));
    this.kindModel.updates++;
    this.saving = this.saving.then(async () => {
      if (this.pg) {
        // Infos accompagnant la photo (nom, origine scan / import, cotes du profil…) fusionnées dans le rendu.
        await this.pg.query(
          `INSERT INTO photos (id, cle_type, creux, rendu) VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (id) DO UPDATE SET cle_type = $2, creux = $3, rendu = COALESCE(photos.rendu, '{}'::jsonb) || $4::jsonb`,
          [id, kind, Math.round(k.creux), JSON.stringify({ ...info, cleType: kind, creux: Math.round(k.creux) })],
        );
        await this.saveModel('taille', id);
      } else if (this.file) {
        const rec = this.file.photos.find((x) => x.id === id);
        if (rec) rec.rendu = { ...rec.rendu, ...info, cleType: kind, creux: Math.round(k.creux) };
        await this.saveFile();
      }
    }).catch((e: Error) => console.warn(`[cleservia] type de clé non enregistré : ${e.message}`));
    await this.saving;
    // Confiance du modèle dans le type retenu par la règle (avant mise à jour).
    return { kind, creux: Math.round(k.creux), confidence: Math.round((y ? p : 1 - p) * 100), updates: this.kindModel.updates };
  }

  /** Photo traitée : enregistre paramètres + rendu et applique la mise à jour des poids proposée. */
  async record(rec: PhotoRecord, delta: number[]) {
    await this.load();
    if (delta.some((d) => d !== 0)) {
      this.model.weights = this.model.weights.map((w, i) => clamp(w + (delta[i] ?? 0)));
      this.model.updates++;
    }
    await this.persist(rec);
  }

  /** Avis de l'utilisateur sur l'ombre d'une photo : « ombre » restée → seuil abaissé ; clé « rognée » → relevé. */
  async feedback(id: string, verdict: Verdict) {
    await this.load();
    if (verdict !== 'ok') this.applyShadowVerdict(verdict);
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

  /** Historique des poids (table immuable « ponderations »), plus récents d'abord. */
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
        count(*) FILTER (WHERE detourage IS NOT NULL)::int AS n_detourage,
        count(*) FILTER (WHERE detourage = 'ok')::int AS detourage_ok
      FROM scan_feedback`);
    out.questionnaires = rows[0];
    const series = await this.pg.query(
      `SELECT created_at, modele, poids, source FROM (SELECT * FROM ponderations ORDER BY id DESC LIMIT 300) t ORDER BY created_at`,
    );
    const pick = (model: string, i: number) =>
      series.rows.filter((r) => r.modele === model).map((r) => ({ t: r.created_at, v: Number((r.poids as number[])[i]), source: r.source }));
    out.series = {
      biaisOmbre: pick('ombre', 0),
      sensibiliteCreux: pick('reglages', 0),
      couvertureOmbre: pick('reglages', 1),
      decalageButee: pick('reglages', 4),
      biaisTaille: pick('taille', 0),
    };
    out.usage = await this.usage();
    return out;
  }

  /** Taille de la base et nombre de lignes par table. */
  async usage() {
    await this.load();
    if (!this.pg) return { backend: this.backend };
    const size = await this.pg.query('SELECT pg_database_size(current_database())::bigint AS b');
    const counts: Record<string, number> = {};
    for (const t of [...LOG_TABLES, 'ponderations', 'references_cles', 'reference_profils']) {
      const { rows } = await this.pg.query(`SELECT count(*)::int AS n FROM ${t}`);
      counts[t] = Number(rows[0].n);
    }
    return { backend: this.backend, tailleMo: Math.round(Number(size.rows[0].b) / 1048576), maxMo: Math.round(MAX_DB_BYTES / 1048576), lignes: counts };
  }

  /**
   * Purge quand la base est pleine : tant qu'elle dépasse MAX_DB_BYTES (5 passes au plus), les 10 % de lignes les plus
   * anciennes de chaque table de journal (photos, scan_feedback, placements) sont effacées, puis l'espace est rendu
   * (VACUUM FULL de ces tables). Les poids (shadow_model) et leur historique (ponderations) ne sont jamais touchés.
   */
  async prune() {
    if (!this.pg) return;
    try {
      for (let pass = 0; pass < 5; pass++) {
        const { rows } = await this.pg.query('SELECT pg_database_size(current_database())::bigint AS b');
        if (Number(rows[0].b) <= MAX_DB_BYTES) return;
        for (const t of LOG_TABLES) {
          await this.pg.query(
            `DELETE FROM ${t} WHERE ctid IN (SELECT ctid FROM ${t} ORDER BY created_at ASC LIMIT GREATEST(1, (SELECT (count(*) * ${PURGE_FRACTION})::int FROM ${t})))`,
          );
          await this.pg.query(`VACUUM FULL ${t}`);
        }
        console.log(`[cleservia] base pleine : 10 % des plus anciennes lignes de journal effacées (passe ${pass + 1}).`);
      }
    } catch (e) {
      console.warn(`[cleservia] purge impossible : ${(e as Error).message}`);
    }
  }

  /** Journal des derniers scans (plus récents d'abord), avec vignette, paramètres, rendu, type de clé et avis. */
  /**
   * Profondeur des creux en mm de chaque scan enregistré (dernier placement de chaque photo, le plus récent d'abord).
   * Seules les profondeurs en mm sont rendues : un scan sans échelle a une liste vide.
   */
  async depths(limit = 500): Promise<ScanDepths[]> {
    await this.load();
    const n = Math.max(1, Math.min(2000, Math.round(limit) || 500));
    const out = (id: string, createdAt: string, rendu: Record<string, unknown>, cleType: unknown, m: Record<string, unknown> | null): ScanDepths => {
      const creux = Array.isArray(m?.creux) ? (m!.creux as Array<Record<string, unknown>>) : [];
      const fin = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
      // Profondeurs des repères (celles affichées sur la photo) si enregistrées, sinon celles des creux du profil.
      const mm = Array.isArray(m?.profondeursReperesMm) && (m!.profondeursReperesMm as unknown[]).some((v) => fin(v) !== null)
        ? (m!.profondeursReperesMm as unknown[]).map(fin)
        : creux.map((c) => fin(c.profondeurMm));
      return {
        id,
        createdAt,
        fichier: (typeof m?.fichier === 'string' ? m.fichier : typeof rendu.fileName === 'string' ? rendu.fileName : null) as string | null,
        reference: typeof m?.reference === 'string' ? m.reference : null,
        cleType: typeof cleType === 'string' ? cleType : typeof rendu.cleType === 'string' ? (rendu.cleType as string) : null,
        profondeursMm: mm.every((v) => v === null) ? [] : mm,
      };
    };
    if (this.pg) {
      const { rows } = await this.pg.query(
        `SELECT p.id, p.created_at, p.rendu, p.cle_type, pl.mesures FROM photos p LEFT JOIN placements pl ON pl.photo_id = p.id
         ORDER BY p.created_at DESC LIMIT $1`,
        [n],
      );
      return rows.map((r) => out(String(r.id), new Date(r.created_at as string).toISOString(), (r.rendu as Record<string, unknown>) ?? {}, r.cle_type, (r.mesures as Record<string, unknown>) ?? null));
    }
    const pl = new Map(this.placementsFile.map((x) => [x.photoId, x.mesures ?? null]));
    return [...(this.file?.photos ?? [])].reverse().slice(0, n).map((p) => out(p.id, p.createdAt, p.rendu ?? {}, null, pl.get(p.id) ?? null));
  }

  /**
   * Scan enregistré dans cleservia dès l'envoi : photo complète (JPEG de la version courante), dimensions et nom.
   * Réécrit à chaque nouvelle version (rotation, alignement, mise à l'échelle).
   */
  async saveScan(id: string, jpeg: Buffer, width: number, height: number, info: Record<string, unknown> = {}) {
    await this.load();
    if (!this.pg) return;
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
    const { rows } = await this.pg.query('SELECT image FROM photos WHERE id = $1', [id]);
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
        await this.saveModel('ombre', rec.id);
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
    // Historique immuable : une ligne par modèle dont les poids ont changé depuis la dernière écriture.
    for (const [name, m] of [['ombre', this.model], ['taille', this.kindModel], ['reglages', this.reglages]] as const) {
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
      `INSERT INTO shadow_model (name, weights, updates, updated_at) VALUES ('ombre', $1, $2, now())
       ON CONFLICT (name) DO UPDATE SET weights = $1, updates = $2, updated_at = now()`,
      [JSON.stringify(this.model.weights), this.model.updates],
    );
    await this.pg!.query(
      `INSERT INTO shadow_model (name, weights, updates, updated_at) VALUES ('taille', $1, $2, now())
       ON CONFLICT (name) DO UPDATE SET weights = $1, updates = $2, updated_at = now()`,
      [JSON.stringify(this.kindModel.weights), this.kindModel.updates],
    );
    await this.pg!.query(
      `INSERT INTO shadow_model (name, weights, updates, updated_at) VALUES ('reglages', $1, $2, now())
       ON CONFLICT (name) DO UPDATE SET weights = $1, updates = $2, updated_at = now()`,
      [JSON.stringify(this.reglages.weights), this.reglages.updates],
    );
  }

  private async saveFile() {
    this.file!.model = this.model;
    this.file!.kindModel = this.kindModel;
    this.file!.reglages = this.reglages;
    this.file!.forms = this.forms;
    this.file!.placements = this.placementsFile;
    const path = filePath();
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, JSON.stringify(this.file));
  }
}

/** Caractéristiques du perceptron « taille » (voir KIND_FEATURES). */
function kindFeatures(k: KindInput): number[] {
  const h = k.nominal > 0 ? k.nominal : 1;
  return [1, Math.min(10, Math.max(0, k.creux)) / 10, Math.min(1, Math.max(0, k.depthMax / h)), Math.min(100, Math.max(0, k.removedPercent)) / 100, Math.min(1, Math.max(0, k.depthStd / h))];
}
function sanitizeReglages(m: Model): Model {
  const w = Array.isArray(m.weights) ? m.weights.map(Number) : [];
  const at = (i: number, lo: number, hi: number) => (Number.isFinite(w[i]) ? Math.max(lo, Math.min(hi, w[i])) : REGLAGES_PRIOR[i]);
  return { weights: [at(0, 0.5, 2), at(1, 0.05, 0.8), at(2, 0.15, 0.6), Number.isFinite(w[3]) ? w[3] : 0, Number.isFinite(w[4]) ? clampOffset(w[4]) : 0], updates: Number.isFinite(m.updates) ? m.updates : 0 };
}
const r3 = (v: number) => Math.round(v * 1000) / 1000;
/** Décalage de butée borné à ± 8 % de la longueur. */
const clampOffset = (v: number) => Math.max(-0.08, Math.min(0.08, r3(v)));

const filePath = () => process.env.CLESERVIA_FILE || join(process.cwd(), 'data', 'cleservia.json');
const clamp = (v: number, lim = 6) => Math.max(-lim, Math.min(lim, Number.isFinite(v) ? v : 0));
function sanitize(m: Model, prior: number[] = SHADOW_PRIOR): Model {
  const lim = prior === SHADOW_PRIOR ? 6 : 20;
  const w = Array.isArray(m.weights) && m.weights.length === prior.length ? m.weights.map((v) => clamp(v, lim)) : [...prior];
  return { weights: w, updates: Number.isFinite(m.updates) ? m.updates : 0 };
}

/** Base d'apprentissage partagée par tout le serveur. */
export const learning = new LearningStore();
