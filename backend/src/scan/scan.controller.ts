import { BadRequestException, Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { Modele, ScanRecu, Session } from '../../../shared/types';
import { SessionCourante } from '../auth/auth.guard';
import { ModeleService } from './modele.service';
import { ScanService } from './scan.service';
import { ScanInvalide, lireScan } from './validation';

@Controller('api/scans')
export class ScanController {
  constructor(
    private readonly scans: ScanService,
    private readonly modele: ModeleService,
  ) {}

  /** Modèle courant, appliqué par le navigateur au placement automatique. */
  @Get('modele')
  lireModele(): Promise<Modele> {
    return this.modele.lire();
  }

  /** Enregistre un scan (à la fin de l'analyse, puis à chaque correction validée). */
  @Post()
  @HttpCode(200)
  enregistrer(@Body() corps: unknown, @SessionCourante() session: Session): Promise<ScanRecu> {
    try {
      return this.scans.enregistrer(lireScan(corps), session.nom);
    } catch (e) {
      if (e instanceof ScanInvalide) throw new BadRequestException(e.message);
      throw e;
    }
  }
}
