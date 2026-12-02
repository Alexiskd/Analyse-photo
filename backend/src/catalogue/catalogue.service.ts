import { BadRequestException, Injectable } from '@nestjs/common';
import { normReference } from '../../../shared/reference';
import type { Ebauche, EbaucheModif } from '../../../shared/types';
import { Db, type Ligne } from '../db/db.service';

const nombre = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** Cote ou nombre de creux reçu du navigateur : null (inconnu) ou un nombre dans les bornes. */
function borne(v: unknown, quoi: string, min: number, max: number): number | null {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new BadRequestException(`${quoi} : valeur entre ${min} et ${max}.`);
  return v;
}

/**
 * Catalogue d'ébauches : les références de la table « references_cles » (dont les 85 du catalogue d'origine) et les
 * gabarits Silca de « gabarits_ebauches ». Les cotes modifiées sont écrites dans « references_cles » ; un gabarit
 * n'est jamais modifié.
 */
@Injectable()
export class CatalogueService {
  constructor(private readonly db: Db) {}

  private ebauche(r: Ligne): Ebauche {
    const gabarit = (r.donnees && typeof r.donnees === 'object' ? r.donnees : null) as Record<string, unknown> | null;
    return {
      reference: String(r.reference),
      libelle: String(r.libelle ?? r.reference),
      fabricant: typeof r.marque === 'string' && r.marque ? r.marque : null,
      // Cote de la fiche si elle est renseignée, sinon celle du gabarit Silca.
      xMm: nombre(r.longueur_mm) ?? nombre(gabarit?.longueurMm),
      yMm: nombre(r.largeur_mm) ?? nombre(gabarit?.largeurMm),
      creux: typeof r.creux === 'number' ? r.creux : null,
      gabarit: !!gabarit,
    };
  }

  private readonly requete = `
    SELECT COALESCE(r.reference, g.reference) AS reference, r.libelle, r.marque, r.longueur_mm, r.largeur_mm, r.creux, g.donnees
    FROM references_cles r FULL JOIN gabarits_ebauches g ON g.reference = r.reference`;

  async lister(): Promise<Ebauche[]> {
    return (await this.db.lignes(`${this.requete} ORDER BY 1`)).map((r) => this.ebauche(r));
  }

  /** Crée ou modifie une référence (dimensions, nombre de creux, fabricant, libellé). */
  async modifier(referenceSaisie: string, m: EbaucheModif): Promise<Ebauche> {
    const reference = normReference(referenceSaisie);
    if (!reference || reference.length > 40) throw new BadRequestException('Référence invalide.');
    const texte = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    const libelle = texte(m.libelle, 60) ?? referenceSaisie.trim().toUpperCase().slice(0, 60);
    const champs = {
      marque: m.fabricant === undefined ? undefined : texte(m.fabricant, 60),
      longueur_mm: m.xMm === undefined ? undefined : borne(m.xMm, 'Cote X', 1, 200),
      largeur_mm: m.yMm === undefined ? undefined : borne(m.yMm, 'Cote Y', 1, 60),
      creux: m.creux === undefined ? undefined : borne(m.creux, 'Nombre de creux', 0, 20),
    };
    await this.db.lignes('INSERT INTO references_cles (reference, libelle) VALUES ($1, $2) ON CONFLICT (reference) DO NOTHING', [reference, libelle]);
    if (m.libelle !== undefined) await this.db.lignes('UPDATE references_cles SET libelle = $2, updated_at = now() WHERE reference = $1', [reference, libelle]);
    for (const [colonne, valeur] of Object.entries(champs))
      if (valeur !== undefined) {
        const v = colonne === 'creux' && valeur !== null ? Math.round(valeur as number) : valeur;
        // Le nom de colonne vient de la liste ci-dessus, jamais du navigateur.
        await this.db.lignes(`UPDATE references_cles SET ${colonne} = $2, updated_at = now() WHERE reference = $1`, [reference, v]);
      }
    const ligne = await this.db.une(`${this.requete} WHERE COALESCE(r.reference, g.reference) = $1`, [reference]);
    return this.ebauche(ligne as Ligne);
  }
}
