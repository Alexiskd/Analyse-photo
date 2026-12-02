import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { mesurer } from '../../../shared/mesure/placement';
import { typeCle } from '../../../shared/mesure/type-cle';
import type { ScanEnvoi, ScanRecu } from '../../../shared/types';
import { Db } from '../db/db.service';
import { reprendreAncienScan } from './ancien';
import { ModeleService } from './modele.service';
import { ReferencesService } from './references.service';

@Injectable()
export class ScanService implements OnApplicationBootstrap {
  private readonly journal = new Logger('scan');

  constructor(
    private readonly db: Db,
    private readonly modele: ModeleService,
    private readonly references: ReferencesService,
  ) {}

  /**
   * Enregistre un scan dans cleservia : la photo redressée et son type dans « photos », l'échelle, les placements et
   * les profondeurs dans « scan_mesures ». Les mesures sont recalculées ici à partir du placement et de l'échelle
   * (même fonction que dans le navigateur). La première validation d'un scan fait avancer le modèle.
   */
  async enregistrer(scan: ScanEnvoi, utilisateur: string): Promise<ScanRecu> {
    const creux = mesurer(scan.placement, scan.echelle);
    const type = typeCle(creux.filter((c) => c.profil === 'haut').length);
    const groupe = await this.references.rattacher(scan.fabricant, scan.reference);
    const avant = await this.db.une<{ fab_ref: string | null; valide: boolean | null }>(
      'SELECT p.fab_ref, s.valide FROM photos p LEFT JOIN scan_mesures s ON s.photo_id = p.id WHERE p.id = $1',
      [scan.id],
    );
    const image = scan.image ? Buffer.from(scan.image.slice(scan.image.indexOf(',') + 1), 'base64') : null;
    await this.db.lignes(
      `INSERT INTO photos (id, width, height, image, cle_type, creux, fab_ref) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET cle_type = EXCLUDED.cle_type, creux = EXCLUDED.creux, fab_ref = EXCLUDED.fab_ref,
         image = COALESCE(EXCLUDED.image, photos.image)`,
      [scan.id, Math.round(scan.largeur), Math.round(scan.hauteur), image, type, creux.length, groupe?.cle ?? null],
    );
    await this.db.lignes(
      `INSERT INTO scan_mesures (photo_id, utilisateur, valide, double_profil, x_mm, y_mm, source_x, source_y, creux, placement, placement_auto, profil)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb)
       ON CONFLICT (photo_id) DO UPDATE SET maj_le = now(), origine = 'scan', utilisateur = EXCLUDED.utilisateur,
         valide = scan_mesures.valide OR EXCLUDED.valide, double_profil = EXCLUDED.double_profil,
         x_mm = EXCLUDED.x_mm, y_mm = EXCLUDED.y_mm, source_x = EXCLUDED.source_x, source_y = EXCLUDED.source_y,
         creux = EXCLUDED.creux, placement = EXCLUDED.placement,
         placement_auto = COALESCE(scan_mesures.placement_auto, EXCLUDED.placement_auto),
         profil = COALESCE(scan_mesures.profil, EXCLUDED.profil)`,
      [
        scan.id, utilisateur, scan.valide, scan.placement.doubleProfil,
        scan.echelle.xMm, scan.echelle.yMm, scan.echelle.sourceX, scan.echelle.sourceY,
        JSON.stringify(creux), JSON.stringify(scan.placement), JSON.stringify(scan.placementAuto), JSON.stringify(scan.profil),
      ],
    );
    await this.references.recompter([groupe?.cle, avant?.fab_ref]);
    // Mes corrections servent de données d'apprentissage : une fois par scan, à sa première validation.
    const modele = scan.valide && !avant?.valide ? await this.modele.valider(scan.placementAuto, scan.placement) : await this.modele.lire();
    return { id: scan.id, type, groupe, modele };
  }

  /** Au démarrage, en tâche de fond : reprise des scans de l'ancienne app pas encore recopiés. */
  onApplicationBootstrap(): void {
    void this.reprendreAnciensScans().catch((e: Error) => this.journal.warn(`Reprise des anciens scans interrompue : ${e.message}`));
  }

  /**
   * Recopie par lots les mesures des anciens scans dans « scan_mesures » (origine « ancien »). Les scans fictifs
   * générés par l'ancienne app sont laissés de côté. Lecture seule sur les anciennes tables.
   */
  async reprendreAnciensScans(): Promise<number> {
    if (!(await this.db.tableExiste('placements'))) return 0;
    let total = 0;
    for (;;) {
      const lot = await this.db.lignes(
        `SELECT p.id, p.created_at, p.rendu, pl.mesures FROM photos p LEFT JOIN placements pl ON pl.photo_id = p.id
         WHERE NOT EXISTS (SELECT 1 FROM scan_mesures s WHERE s.photo_id = p.id)
           AND NOT (COALESCE(p.rendu, '{}'::jsonb) ? 'fictif')
         ORDER BY p.created_at LIMIT 200`,
      );
      if (!lot.length) break;
      for (const l of lot) {
        const ancien = reprendreAncienScan(l.rendu, l.mesures);
        await this.db.lignes(
          `INSERT INTO scan_mesures (photo_id, cree_le, maj_le, origine, double_profil, creux)
           VALUES ($1, $2, $2, 'ancien', $3, $4::jsonb) ON CONFLICT (photo_id) DO NOTHING`,
          [l.id, l.created_at, ancien.doubleProfil, JSON.stringify(ancien.creux)],
        );
      }
      total += lot.length;
    }
    if (total) this.journal.log(`${total} ancien(s) scan(s) repris dans scan_mesures.`);
    return total;
  }
}
