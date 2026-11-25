/**
 * Base d'apprentissage « cleservia » : poids du perceptron d'ombre et, pour chaque photo envoyée, ses paramètres
 * (taille, caractéristiques de l'ombre, poids utilisés) et son rendu (bande retirée, vignette du détourage, avis).
 *
 * Postgres Render si DATABASE_URL est défini (base « cleservia »), sinon un fichier JSON local
 * (CLESERVIA_FILE, défaut data/cleservia.json). Le modèle est chargé au démarrage et sauvegardé après chaque photo :
 * il s'améliore à chaque nouvelle image, même après un redéploiement.
 */
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { SHADOW_PRIOR } from './shadow-cut';

export type Verdict = 'ok' | 'ombre' | 'rogne';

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
);`;

/** Pas d'apprentissage d'un avis utilisateur sur le biais (seuil de coupe). */
const FEEDBACK_STEP = 0.15;
const MAX_FILE_PHOTOS = 500;

class LearningStore {
  private model: Model = { weights: [...SHADOW_PRIOR], updates: 0 };
  private pg: PgClient | null = null;
  private file: { model: Model; photos: PhotoRecord[] } | null = null;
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
      this.backend = 'postgres';
    } else {
      const path = filePath();
      try {
        this.file = JSON.parse(await fs.readFile(path, 'utf8'));
        if (this.file?.model) this.model = sanitize(this.file.model);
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
    return { backend: this.backend, updates: this.model.updates, weights: this.weights() };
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
  }

  private async saveFile() {
    this.file!.model = this.model;
    const path = filePath();
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, JSON.stringify(this.file));
  }
}

const filePath = () => process.env.CLESERVIA_FILE || join(process.cwd(), 'data', 'cleservia.json');
const clamp = (v: number) => Math.max(-6, Math.min(6, Number.isFinite(v) ? v : 0));
function sanitize(m: Model): Model {
  const w = Array.isArray(m.weights) && m.weights.length === SHADOW_PRIOR.length ? m.weights.map(clamp) : [...SHADOW_PRIOR];
  return { weights: w, updates: Number.isFinite(m.updates) ? m.updates : 0 };
}

/** Base d'apprentissage partagée par tout le serveur. */
export const learning = new LearningStore();
