/**
 * Base cleservia locale, compilée dans le logiciel : PGlite (PostgreSQL complet compilé en WebAssembly, sans serveur ni
 * internet), enregistrée dans un dossier (CLESERVIA_LOCAL, sur la clé USB de la version portable). Mêmes tables et mêmes
 * requêtes qu'avec la base Postgres de Render ; les résultats sont rendus comme ceux du module « pg ».
 */
import { mkdirSync } from 'node:fs';
import type { PgClient } from './learning-store';

type Ligne = Record<string, unknown>;

/** Valeurs rendues comme « pg » : bytea → Buffer, int8 → nombre (ou texte au-delà de 2^53). */
function commePg(v: unknown): unknown {
  if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (v instanceof Uint8Array && !Buffer.isBuffer(v)) return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  return v;
}
const lignes = (rows: Ligne[] | undefined) => (rows ?? []).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, commePg(v)])));

export async function ouvrirBaseLocale(dossier: string): Promise<PgClient> {
  mkdirSync(dossier, { recursive: true });
  // Import dynamique : la version en ligne (Render) n'en a pas besoin.
  const { PGlite } = (await import('@electric-sql/pglite')) as typeof import('@electric-sql/pglite');
  const db = await PGlite.create(dossier);
  // Une seule requête à la fois (PGlite n'a qu'une connexion) : les appels sont mis en file.
  let file: Promise<unknown> = Promise.resolve();
  const enFile = <T>(f: () => Promise<T>): Promise<T> => {
    const p = file.then(f, f);
    file = p.catch(() => undefined);
    return p;
  };
  return {
    query: (sql: string, params?: unknown[]) =>
      enFile(async () => {
        // Plusieurs instructions sans paramètre (schéma) : exec ; sinon requête préparée.
        if (!params?.length) {
          const res = await db.exec(sql);
          return { rows: lignes((res[res.length - 1]?.rows as Ligne[] | undefined) ?? []) };
        }
        const res = await db.query<Ligne>(sql, params);
        return { rows: lignes(res.rows) };
      }),
  };
}
