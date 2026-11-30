/**
 * Fabricant et référence saisis dans l'échelle de la clé (cleservia) :
 * - table « fabricant_references » : une ligne par référence (fabricant + référence mis en forme en clé primaire, noms
 *   affichés, saisies déjà rencontrées, nombre de scans) ; jamais purgée ;
 * - colonne « photos.fab_ref » : lien de chaque scan vers sa référence ; tous les scans d'une même référence sont
 *   retrouvés ensemble (index), même saisis avec des majuscules, espaces ou fautes de frappe différentes (fab-ref.ts).
 * Sans DATABASE_URL : fichier local (FAB_REFS_FILE, défaut data/fab-references.json).
 */
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { learning, PgClient } from '../apprentissage/learning-store';
import { FabRefEntree, cleFabRef, propre, resoudre } from './fab-ref';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS fabricant_references (
  cle text PRIMARY KEY,
  fabricant text NOT NULL,
  reference text NOT NULL,
  fabricant_norm text NOT NULL,
  reference_norm text NOT NULL,
  saisies jsonb NOT NULL DEFAULT '[]'::jsonb,
  scans integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fabricant_references_ref ON fabricant_references (reference_norm);
ALTER TABLE photos ADD COLUMN IF NOT EXISTS fab_ref text REFERENCES fabricant_references (cle) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS photos_fab_ref ON photos (fab_ref);
`;

export interface FabRef {
  cle: string;
  fabricant: string;
  reference: string;
  /** Nombre de scans associés. */
  scans: number;
}

/** Résultat d'une association scan → référence. */
export interface FabRefAssociation extends FabRef {
  maniere: 'exacte' | 'sans-fabricant' | 'faute-de-frappe' | 'nouvelle';
  /** Scans de la même référence (plus récents d'abord). */
  scansIds: string[];
}

interface FileDb {
  refs: Record<string, FabRefEntree & { saisies: string[]; createdAt: string }>;
  /** photo → clé de sa référence. */
  scans: Record<string, string>;
}

const filePath = () => process.env.FAB_REFS_FILE || join(process.cwd(), 'data', 'fab-references.json');

class FabRefStore {
  private pg: PgClient | null = null;
  private file: FileDb | null = null;
  private loading: Promise<void> | null = null;

  load(): Promise<void> {
    this.loading ??= (async () => {
      await learning.load();
      this.pg = learning.db();
      if (this.pg) {
        await this.pg.query(SCHEMA);
        return;
      }
      try {
        this.file = JSON.parse(await fs.readFile(filePath(), 'utf8')) as FileDb;
        this.file.refs ??= {};
        this.file.scans ??= {};
      } catch {
        this.file = { refs: {}, scans: {} };
      }
    })().catch((e: Error) => {
      console.warn(`[fabricant-références] base indisponible (${e.message}) : en mémoire.`);
      this.pg = null;
      this.file = { refs: {}, scans: {} };
    });
    return this.loading;
  }

  private async saveFile() {
    if (!this.file) return;
    await fs.mkdir(dirname(filePath()), { recursive: true }).catch(() => undefined);
    await fs.writeFile(filePath(), JSON.stringify(this.file)).catch(() => undefined);
  }

  private async entrees(): Promise<FabRefEntree[]> {
    if (this.pg) {
      const { rows } = await this.pg.query('SELECT cle, fabricant, reference, fabricant_norm, reference_norm FROM fabricant_references');
      return rows.map((r) => ({ cle: String(r.cle), fabricant: String(r.fabricant), reference: String(r.reference), fabricantNorm: String(r.fabricant_norm), referenceNorm: String(r.reference_norm) }));
    }
    return Object.values(this.file!.refs);
  }

  /** Scans d'une référence (plus récents d'abord). */
  private async scansDe(cle: string): Promise<string[]> {
    if (this.pg) {
      const { rows } = await this.pg.query('SELECT id FROM photos WHERE fab_ref = $1 ORDER BY created_at DESC LIMIT 500', [cle]);
      return rows.map((r) => String(r.id));
    }
    return Object.entries(this.file!.scans)
      .filter(([, c]) => c === cle)
      .map(([id]) => id)
      .reverse();
  }

  /** Recompte les scans des références touchées. */
  private async recompter(cles: string[]) {
    if (!this.pg) return;
    for (const c of new Set(cles))
      await this.pg.query('UPDATE fabricant_references SET scans = (SELECT count(*) FROM photos WHERE fab_ref = $1), updated_at = now() WHERE cle = $1', [c]);
  }

  /**
   * Associe un scan au fabricant et à la référence saisis : la référence existante est retrouvée malgré les majuscules,
   * espaces, tirets, accents ou une faute de frappe ; sinon elle est créée. Le scan rejoint les autres scans de la
   * même référence (il quitte la précédente s'il en avait une).
   */
  async associer(photoId: string, fabricantSaisi: string | null, referenceSaisie: string): Promise<FabRefAssociation> {
    await this.load();
    const r = resoudre(fabricantSaisi, referenceSaisie, await this.entrees());
    if (!r.referenceNorm) throw new Error('référence vide');
    const saisie = `${fabricantSaisi ?? ''} / ${referenceSaisie}`.trim().slice(0, 120);
    const nom = propre(fabricantSaisi, referenceSaisie);
    // Référence existante : son nom affiché est gardé (première saisie) ; un fabricant manquant est complété.
    const cle = r.entree?.cle ?? cleFabRef(r.fabricantNorm, r.referenceNorm);
    let ancienne: string | null = null;
    if (this.pg) {
      const { rows } = await this.pg.query('SELECT fab_ref FROM photos WHERE id = $1', [photoId]);
      ancienne = (rows[0]?.fab_ref as string | null) ?? null;
      await this.pg.query(
        `INSERT INTO fabricant_references (cle, fabricant, reference, fabricant_norm, reference_norm, saisies)
         VALUES ($1, $2, $3, $4, $5, jsonb_build_array($6::text))
         ON CONFLICT (cle) DO UPDATE SET
           fabricant = CASE WHEN fabricant_references.fabricant = '' THEN EXCLUDED.fabricant ELSE fabricant_references.fabricant END,
           fabricant_norm = CASE WHEN fabricant_references.fabricant_norm = '' THEN EXCLUDED.fabricant_norm ELSE fabricant_references.fabricant_norm END,
           saisies = CASE WHEN fabricant_references.saisies ? $6::text THEN fabricant_references.saisies
                          ELSE (fabricant_references.saisies || jsonb_build_array($6::text)) END,
           updated_at = now()`,
        [cle, nom.fabricant, r.entree?.reference ?? nom.reference, r.entree?.fabricantNorm || r.fabricantNorm, r.entree?.referenceNorm ?? r.referenceNorm, saisie],
      );
      // Scan pas encore dans « photos » (enregistrement en cours) : ligne minimale, complétée ensuite par l'app.
      await this.pg.query('INSERT INTO photos (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [photoId]);
      await this.pg.query('UPDATE photos SET fab_ref = $1 WHERE id = $2', [cle, photoId]);
      await this.recompter([cle, ...(ancienne && ancienne !== cle ? [ancienne] : [])]);
    } else {
      const f = this.file!;
      ancienne = f.scans[photoId] ?? null;
      const e = f.refs[cle];
      if (e) {
        if (!e.fabricant && nom.fabricant) {
          e.fabricant = nom.fabricant;
          e.fabricantNorm = r.fabricantNorm;
        }
        if (!e.saisies.includes(saisie)) e.saisies.push(saisie);
      } else {
        f.refs[cle] = { cle, fabricant: nom.fabricant, reference: nom.reference, fabricantNorm: r.fabricantNorm, referenceNorm: r.referenceNorm, saisies: [saisie], createdAt: new Date().toISOString() };
      }
      delete f.scans[photoId];
      f.scans[photoId] = cle;
      await this.saveFile();
    }
    const fiche = await this.fiche(cle);
    const scansIds = await this.scansDe(cle);
    return { ...fiche!, scans: scansIds.length, maniere: r.maniere, scansIds };
  }

  /** Référence associée à un scan (null s'il n'en a pas). */
  async duScan(photoId: string): Promise<FabRef | null> {
    await this.load();
    if (this.pg) {
      const { rows } = await this.pg.query('SELECT fab_ref FROM photos WHERE id = $1', [photoId]);
      const c = rows[0]?.fab_ref as string | undefined;
      return c ? this.fiche(c) : null;
    }
    const c = this.file!.scans[photoId];
    return c ? this.fiche(c) : null;
  }

  /** Références de plusieurs scans d'un coup (rapport des scans), par photo. */
  async desScans(ids: string[]): Promise<Map<string, FabRef>> {
    await this.load();
    const out = new Map<string, FabRef>();
    if (!ids.length) return out;
    if (this.pg) {
      const { rows } = await this.pg.query(
        `SELECT p.id, r.cle, r.fabricant, r.reference, r.scans FROM photos p JOIN fabricant_references r ON r.cle = p.fab_ref WHERE p.id = ANY($1::uuid[])`,
        [ids],
      );
      for (const r of rows) out.set(String(r.id), { cle: String(r.cle), fabricant: String(r.fabricant), reference: String(r.reference), scans: Number(r.scans) || 0 });
      return out;
    }
    const compte = new Map<string, number>();
    for (const c of Object.values(this.file!.scans)) compte.set(c, (compte.get(c) ?? 0) + 1);
    for (const id of ids) {
      const e = this.file!.refs[this.file!.scans[id] ?? ''];
      if (e) out.set(id, { cle: e.cle, fabricant: e.fabricant, reference: e.reference, scans: compte.get(e.cle) ?? 0 });
    }
    return out;
  }

  /** Toutes les références saisies avec leurs scans (regroupés), les plus fournies d'abord. */
  async liste(): Promise<Array<FabRef & { scansIds: string[] }>> {
    await this.load();
    if (this.pg) {
      const { rows } = await this.pg.query(
        `SELECT r.cle, r.fabricant, r.reference, COALESCE(array_agg(p.id ORDER BY p.created_at DESC) FILTER (WHERE p.id IS NOT NULL), '{}') AS ids
         FROM fabricant_references r LEFT JOIN photos p ON p.fab_ref = r.cle GROUP BY r.cle ORDER BY count(p.id) DESC, r.reference`,
      );
      return rows.map((r) => {
        const ids = ((r.ids as unknown[]) ?? []).map(String);
        return { cle: String(r.cle), fabricant: String(r.fabricant), reference: String(r.reference), scans: ids.length, scansIds: ids };
      });
    }
    const f = this.file!;
    return Object.values(f.refs)
      .map((e) => {
        const ids = Object.entries(f.scans).filter(([, c]) => c === e.cle).map(([id]) => id).reverse();
        return { cle: e.cle, fabricant: e.fabricant, reference: e.reference, scans: ids.length, scansIds: ids };
      })
      .sort((a, b) => b.scans - a.scans || a.reference.localeCompare(b.reference));
  }

  private async fiche(cle: string): Promise<FabRef | null> {
    if (this.pg) {
      const { rows } = await this.pg.query('SELECT cle, fabricant, reference, scans FROM fabricant_references WHERE cle = $1', [cle]);
      const r = rows[0];
      return r ? { cle: String(r.cle), fabricant: String(r.fabricant), reference: String(r.reference), scans: Number(r.scans) || 0 } : null;
    }
    const e = this.file!.refs[cle];
    return e ? { cle: e.cle, fabricant: e.fabricant, reference: e.reference, scans: Object.values(this.file!.scans).filter((c) => c === cle).length } : null;
  }
}

export const fabRefs = new FabRefStore();
