import { Injectable } from '@nestjs/common';
import { lireModele, mettreAJourModele } from '../../../shared/mesure/modele';
import type { Modele, Placement } from '../../../shared/types';
import { Db } from '../db/db.service';

/**
 * Le modèle unique de l'app (table « modele_scan », ligne « global »). Lu à la demande, mis à jour à chaque
 * validation : jamais de réentraînement au démarrage du serveur.
 */
@Injectable()
export class ModeleService {
  constructor(private readonly db: Db) {}

  async lire(): Promise<Modele> {
    const ligne = await this.db.une(`SELECT valeurs FROM modele_scan WHERE cle = 'global'`);
    return lireModele(ligne?.valeurs);
  }

  /** Une validation : le modèle avance d'un pas vers les corrections de l'utilisateur. */
  async valider(auto: Placement, valide: Placement): Promise<Modele> {
    const suivant = mettreAJourModele(await this.lire(), auto, valide);
    await this.db.lignes(
      `INSERT INTO modele_scan (cle, valeurs) VALUES ('global', $1::jsonb)
       ON CONFLICT (cle) DO UPDATE SET valeurs = EXCLUDED.valeurs, maj_le = now()`,
      [JSON.stringify(suivant)],
    );
    return suivant;
  }
}
