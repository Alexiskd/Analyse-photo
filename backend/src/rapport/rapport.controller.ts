import { Controller, Get, Header, NotFoundException, Param, Query, StreamableFile } from '@nestjs/common';
import type { LigneRapport } from '../../../shared/types';
import { csvDesProfondeurs } from './csv';
import { RapportService } from './rapport.service';

@Controller('api/rapport')
export class RapportController {
  constructor(private readonly rapport: RapportService) {}

  @Get()
  lister(@Query('groupe') groupe?: string): Promise<LigneRapport[]> {
    return this.rapport.lister(groupe);
  }

  /** Export CSV des profondeurs en mm, avec le même filtre que la liste. */
  @Get('csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="profondeurs-mm.csv"')
  async csv(@Query('groupe') groupe?: string): Promise<string> {
    return csvDesProfondeurs(await this.rapport.lister(groupe));
  }

  /** Téléchargement de toutes les données (JSON). */
  @Get('export')
  @Header('Content-Disposition', 'attachment; filename="cleservia-scan.json"')
  exporter(): Promise<Record<string, unknown>> {
    return this.rapport.toutesLesDonnees();
  }

  @Get(':id/image')
  @Header('Content-Type', 'image/jpeg')
  @Header('Cache-Control', 'private, max-age=86400')
  async image(@Param('id') id: string): Promise<StreamableFile> {
    const image = await this.rapport.image(id);
    if (!image) throw new NotFoundException('Photo absente.');
    return new StreamableFile(image);
  }
}
