import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Pool } from 'pg';
import { AJOUTS, SOCLE } from './migrations';

export type Ligne = Record<string, unknown>;

/** Accès à la base Postgres cleservia (DATABASE_URL). Toute requête attend la fin des migrations. */
@Injectable()
export class Db implements OnModuleInit, OnModuleDestroy {
  private readonly journal = new Logger('cleservia');
  private pool: Pool | null = null;
  private pret: Promise<Pool> | null = null;

  private ouvrir(): Promise<Pool> {
    this.pret ??= (async () => {
      const url = process.env.DATABASE_URL;
      if (!url) throw new Error('DATABASE_URL manquante : l’app a besoin de la base cleservia.');
      // Adresse externe de Render (nom de domaine complet) : TLS exigé ; adresse interne ou locale : sans.
      const hote = new URL(url).hostname;
      const externe = hote.includes('.') && hote !== '127.0.0.1';
      const pool = new Pool({ connectionString: url, max: 4, ssl: externe ? { rejectUnauthorized: false } : undefined });
      await pool.query(SOCLE);
      await pool.query(AJOUTS);
      this.pool = pool;
      this.journal.log('Base prête (migrations : ajouts seulement).');
      return pool;
    })();
    return this.pret;
  }

  /** Échec au démarrage plutôt qu'à la première requête si la base est injoignable. */
  async onModuleInit(): Promise<void> {
    await this.ouvrir();
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }

  async lignes<T extends Ligne = Ligne>(sql: string, params: unknown[] = []): Promise<T[]> {
    const { rows } = await (await this.ouvrir()).query(sql, params);
    return rows as T[];
  }

  async une<T extends Ligne = Ligne>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (await this.lignes<T>(sql, params))[0] ?? null;
  }

  /** La table existe-t-elle ? (les tables de l'ancienne app peuvent avoir été supprimées.) */
  async tableExiste(nom: string): Promise<boolean> {
    const r = await this.une<{ t: string | null }>('SELECT to_regclass($1)::text AS t', [`public.${nom}`]);
    return !!r?.t;
  }
}
