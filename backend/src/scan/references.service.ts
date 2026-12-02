import { Injectable } from '@nestjs/common';
import { cleFabRef, propre, resoudre, type FabRefEntree } from '../../../shared/reference';
import { Db } from '../db/db.service';

export interface Groupe {
  cle: string;
  fabricant: string;
  reference: string;
}

/**
 * Fabricant et référence saisis par l'utilisateur : les variantes d'une même référence (« Silca CA 2 », « SILCA-ca2 »,
 * une faute de frappe) sont ramenées à la même fiche de la table « fabricant_references ».
 */
@Injectable()
export class ReferencesService {
  constructor(private readonly db: Db) {}

  private async fiches(): Promise<FabRefEntree[]> {
    const lignes = await this.db.lignes('SELECT cle, fabricant, reference, fabricant_norm, reference_norm FROM fabricant_references');
    return lignes.map((r) => ({ cle: String(r.cle), fabricant: String(r.fabricant), reference: String(r.reference), fabricantNorm: String(r.fabricant_norm), referenceNorm: String(r.reference_norm) }));
  }

  /** Fiche de la saisie, retrouvée ou créée ; null sans référence. */
  async rattacher(fabricant: string, reference: string): Promise<Groupe | null> {
    const r = resoudre(fabricant, reference, await this.fiches());
    if (!r.referenceNorm) return null;
    const nom = propre(fabricant, reference);
    const cle = r.entree?.cle ?? cleFabRef(r.fabricantNorm, r.referenceNorm);
    const saisie = `${fabricant} / ${reference}`.trim().slice(0, 120);
    // Fiche existante : son nom affiché est gardé ; un fabricant manquant est complété ; la variante de saisie est notée.
    const fiche = await this.db.une(
      `INSERT INTO fabricant_references (cle, fabricant, reference, fabricant_norm, reference_norm, saisies)
       VALUES ($1, $2, $3, $4, $5, jsonb_build_array($6::text))
       ON CONFLICT (cle) DO UPDATE SET
         fabricant = CASE WHEN fabricant_references.fabricant = '' THEN EXCLUDED.fabricant ELSE fabricant_references.fabricant END,
         fabricant_norm = CASE WHEN fabricant_references.fabricant_norm = '' THEN EXCLUDED.fabricant_norm ELSE fabricant_references.fabricant_norm END,
         saisies = CASE WHEN fabricant_references.saisies ? $6::text THEN fabricant_references.saisies
                        ELSE fabricant_references.saisies || jsonb_build_array($6::text) END,
         updated_at = now()
       RETURNING cle, fabricant, reference`,
      [cle, nom.fabricant, r.entree?.reference ?? nom.reference, r.entree?.fabricantNorm || r.fabricantNorm, r.entree?.referenceNorm ?? r.referenceNorm, saisie],
    );
    return fiche ? { cle: String(fiche.cle), fabricant: String(fiche.fabricant), reference: String(fiche.reference) } : null;
  }

  /** Recompte les scans des fiches touchées. */
  async recompter(cles: Array<string | null | undefined>): Promise<void> {
    for (const cle of new Set(cles.filter((c): c is string => !!c)))
      await this.db.lignes('UPDATE fabricant_references SET scans = (SELECT count(*) FROM photos WHERE fab_ref = $1), updated_at = now() WHERE cle = $1', [cle]);
  }
}
