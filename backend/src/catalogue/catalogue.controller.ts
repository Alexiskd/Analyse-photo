import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import type { Ebauche, EbaucheModif } from '../../../shared/types';
import { CatalogueService } from './catalogue.service';

@Controller('api/catalogue')
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService) {}

  @Get()
  lister(): Promise<Ebauche[]> {
    return this.catalogue.lister();
  }

  @Put(':reference')
  modifier(@Param('reference') reference: string, @Body() corps: EbaucheModif): Promise<Ebauche> {
    return this.catalogue.modifier(reference, corps ?? {});
  }
}
