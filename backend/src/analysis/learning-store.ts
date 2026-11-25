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
import { SHADOW_PRIOR } from './shadow-cut';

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
  feedback?: Verdict;
}

interface Model {
  weights: number[];
  updates: number;
}

interface PgClient {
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
ALTER TABLE photos ADD COLUMN IF NOT EXISTS creux integer;`;

/** Pas d'apprentissage d'un avis utilisateur sur le biais (seuil de coupe). */
const FEEDBACK_STEP = 0.15;
const MAX_FILE_PHOTOS = 500;

class LearningStore {
  private model: Model = { weights: [...SHADOW_PRIOR], updates: 0 };
  private kindModel: Model = { weights: [...KIND_PRIOR], updates: 0 };
  private pg: PgClient | null = null;
  private file: { model: Model; kindModel?: Model; photos: PhotoRecord[] } | null = null;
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
      this.backend = 'postgres';
    } else {
      const path = filePath();
      try {
        this.file = JSON.parse(await fs.readFile(path, 'utf8'));
        if (this.file?.model) this.model = sanitize(this.file.model);
        if (this.file?.kindModel) this.kindModel = sanitize(this.file.kindModel, KIND_PRIOR);
      } catch {
        this.file = { model: this.model, photos: [] };
      }
      this.backend = 'fichier';
    }
    console.log(`[cleservia] modèle d'ombre chargé (${this.backend}, ${this.model.updates} mises à jour).`);
  }

  weights(): number[] {
    return [...this.model.weights];
  }

  info() {
    return { backend: this.backend, updates: this.model.updates, weights: this.weights(), taille: { updates: this.kindModel.updates, weights: [...this.kindModel.weights] } };
  }

  /**
   * Clé taillée ou ébauche : la règle (au moins MIN_CREUX_TAILLEE = 2 creux détectés) donne le type et sert d'étiquette ; le perceptron
   * logistique « taille » (nouveaux poids de cleservia) prédit le même type à partir du profil dense, puis apprend
   * de l'écart (descente de gradient, pas 0,1). Type et nombre de creux sont enregistrés avec la photo.
   */
  async kind(id: string, k: KindInput, info: Record<string, unknown> = {}) {
    await this.load();
    const h = k.nominal > 0 ? k.nominal : 1;
    const f = [1, Math.min(10, Math.max(0, k.creux)) / 10, Math.min(1, Math.max(0, k.depthMax / h)), Math.min(100, Math.max(0, k.removedPercent)) / 100, Math.min(1, Math.max(0, k.depthStd / h))];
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
        await this.saveModel();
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
    if (verdict !== 'ok') {
      this.model.weights[0] = clamp(this.model.weights[0] + (verdict === 'ombre' ? FEEDBACK_STEP : -FEEDBACK_STEP));
      this.model.updates++;
    }
    this.saving = this.saving.then(async () => {
      if (this.pg) {
        await this.pg.query('UPDATE photos SET feedback = $2 WHERE id = $1', [id, verdict]);
        await this.saveModel();
      } else if (this.file) {
        const p = this.file.photos.find((x) => x.id === id);
        if (p) p.feedback = verdict;
        await this.saveFile();
      }
    }).catch((e: Error) => console.warn(`[cleservia] avis non enregistré : ${e.message}`));
    await this.saving;
    return this.info();
  }

  /** Journal des derniers scans (plus récents d'abord), avec vignette, paramètres, rendu, type de clé et avis. */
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
          'INSERT INTO photos (id, width, height, params, rendu, thumbnail) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO UPDATE SET params = $4, rendu = $5, thumbnail = $6',
          [rec.id, rec.width, rec.height, JSON.stringify(rec.params), JSON.stringify(rec.rendu), rec.thumbnail ?? null],
        );
        await this.saveModel();
      } else if (this.file) {
        this.file.photos = [...this.file.photos.filter((p) => p.id !== rec.id), rec].slice(-MAX_FILE_PHOTOS);
        await this.saveFile();
      }
    }).catch((e: Error) => console.warn(`[cleservia] photo non enregistrée : ${e.message}`));
    return this.saving;
  }

  private async saveModel() {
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
  }

  private async saveFile() {
    this.file!.model = this.model;
    this.file!.kindModel = this.kindModel;
    const path = filePath();
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, JSON.stringify(this.file));
  }
}

const filePath = () => process.env.CLESERVIA_FILE || join(process.cwd(), 'data', 'cleservia.json');
const clamp = (v: number, lim = 6) => Math.max(-lim, Math.min(lim, Number.isFinite(v) ? v : 0));
function sanitize(m: Model, prior: number[] = SHADOW_PRIOR): Model {
  const lim = prior === SHADOW_PRIOR ? 6 : 20;
  const w = Array.isArray(m.weights) && m.weights.length === prior.length ? m.weights.map((v) => clamp(v, lim)) : [...prior];
  return { weights: w, updates: Number.isFinite(m.updates) ? m.updates : 0 };
}

/** Base d'apprentissage partagée par tout le serveur. */
export const learning = new LearningStore();
