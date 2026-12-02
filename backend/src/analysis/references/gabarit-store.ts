/**
 * Gabarits d'ébauches tirés des pages du catalogue (mesure/gabarit.ts), un par référence : table « gabarits_ebauches »
 * de cleservia (référence en clé primaire, gabarit en jsonb), sinon fichier local (GABARITS_FILE, défaut
 * data/gabarits.json). Gardés en mémoire : le placement automatique les lit sans attendre la base.
 */
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { learning, PgClient } from '../apprentissage/learning-store';
import type { Gabarit } from '../mesure/gabarit';
import { refKey } from './reference-model';

const filePath = () => process.env.GABARITS_FILE ?? join(process.cwd(), 'data', 'gabarits.json');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS gabarits_ebauches (
  reference text PRIMARY KEY,
  donnees jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)`;

class GabaritStore {
  private pg: PgClient | null = null;
  private loading: Promise<void> | null = null;
  private map = new Map<string, Gabarit>();

  load(): Promise<void> {
    this.loading ??= (async () => {
      await learning.load();
      this.pg = learning.db();
      if (this.pg) {
        await this.pg.query(SCHEMA);
        const { rows } = await this.pg.query('SELECT reference, donnees FROM gabarits_ebauches');
        for (const r of rows) this.map.set(String(r.reference), r.donnees as Gabarit);
      } else {
        try {
          const list = JSON.parse(await fs.readFile(filePath(), 'utf8')) as Gabarit[];
          for (const g of list) this.map.set(refKey(g.reference), g);
        } catch {
          /* pas encore de fichier */
        }
      }
    })().catch((e: Error) => {
      console.warn(`[gabarits] base indisponible (${e.message}) : gabarits en mémoire.`);
      this.pg = null;
    });
    return this.loading;
  }

  /** Gabarits chargés (lecture immédiate, sans attendre la base). */
  list(): Gabarit[] {
    return [...this.map.values()];
  }

  async save(g: Gabarit): Promise<Gabarit> {
    await this.load();
    const key = refKey(g.reference);
    this.map.set(key, g);
    if (this.pg) {
      await this.pg.query(
        `INSERT INTO gabarits_ebauches (reference, donnees) VALUES ($1, $2)
         ON CONFLICT (reference) DO UPDATE SET donnees = EXCLUDED.donnees, updated_at = now()`,
        [key, JSON.stringify(g)],
      );
    } else {
      await fs.mkdir(dirname(filePath()), { recursive: true });
      await fs.writeFile(filePath(), JSON.stringify(this.list(), null, 1));
    }
    return g;
  }

  async remove(reference: string): Promise<boolean> {
    await this.load();
    const key = refKey(reference);
    const had = this.map.delete(key);
    if (this.pg) await this.pg.query('DELETE FROM gabarits_ebauches WHERE reference = $1', [key]);
    else if (had) await fs.writeFile(filePath(), JSON.stringify(this.list(), null, 1));
    return had;
  }
}

export const gabarits = new GabaritStore();
