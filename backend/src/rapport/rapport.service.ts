import { Injectable } from '@nestjs/common';
import type { LigneRapport, Profil } from '../../../shared/types';
import { Db, type Ligne } from '../db/db.service';

/** Rapport des scans : tous les scans de la base (ceux de cette version et ceux repris de l'ancienne app). */
@Injectable()
export class RapportService {
  constructor(private readonly db: Db) {}

  private ligne(r: Ligne): LigneRapport {
    const creux = Array.isArray(r.creux) ? (r.creux as Array<Record<string, unknown>>) : [];
    return {
      id: String(r.id),
      date: new Date(r.created_at as string).toISOString(),
      fabricant: (r.fabricant as string | null) || null,
      reference: (r.reference as string | null) || null,
      groupe: (r.fab_ref as string | null) ?? null,
      type: r.cle_type === 'taillee' || r.cle_type === 'ebauche' ? r.cle_type : null,
      valide: r.valide === true,
      doubleProfil: r.double_profil === true,
      creux: creux.map((c, i) => ({
        profil: (c.profil === 'bas' ? 'bas' : 'haut') as Profil,
        rang: typeof c.rang === 'number' ? c.rang : i + 1,
        profondeurMm: typeof c.profondeurMm === 'number' ? c.profondeurMm : null,
      })),
      ancien: r.origine === 'ancien',
      image: r.image === true,
    };
  }

  /** Scans du plus récent au plus ancien ; `groupe` : seulement ceux d'une référence. */
  async lister(groupe?: string): Promise<LigneRapport[]> {
    const lignes = await this.db.lignes(
      `SELECT p.id, p.created_at, p.cle_type, p.fab_ref, (p.image IS NOT NULL) AS image, f.fabricant, f.reference,
              s.origine, s.valide, s.double_profil, s.creux
       FROM photos p JOIN scan_mesures s ON s.photo_id = p.id LEFT JOIN fabricant_references f ON f.cle = p.fab_ref
       WHERE ($1::text IS NULL OR p.fab_ref = $1)
       ORDER BY p.created_at DESC`,
      [groupe || null],
    );
    return lignes.map((r) => this.ligne(r));
  }

  /** Photo redressée d'un scan (JPEG), null si elle n'est pas en base. */
  async image(id: string): Promise<Buffer | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const r = await this.db.une<{ image: Buffer | null }>('SELECT image FROM photos WHERE id = $1', [id]);
    return r?.image ?? null;
  }

  /** Toutes les données des scans (sans les photos), du catalogue et du modèle, en un seul objet. */
  async toutesLesDonnees(): Promise<Record<string, unknown>> {
    const [scans, references, catalogue, modele] = await Promise.all([
      this.db.lignes(
        `SELECT p.id, p.created_at, p.width, p.height, p.cle_type, p.creux AS nb_creux, p.fab_ref, s.*
         FROM photos p JOIN scan_mesures s ON s.photo_id = p.id ORDER BY p.created_at`,
      ),
      this.db.lignes('SELECT * FROM fabricant_references ORDER BY cle'),
      this.db.lignes('SELECT * FROM references_cles ORDER BY reference'),
      this.db.lignes('SELECT * FROM modele_scan'),
    ]);
    return { exporte_le: new Date().toISOString(), scans, references, catalogue, modele };
  }
}
