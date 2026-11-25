import { Module } from '@nestjs/common';
import { AnalysisController, MeasureController } from './analysis.controller';
import { IdentifyController } from './identify.controller';
import { CatalogController } from './catalog.controller';
import { BlanksController } from './blanks.controller';
import { ImageStoreService } from './image-store.service';

@Module({
  controllers: [AnalysisController, MeasureController, IdentifyController, CatalogController, BlanksController],
  providers: [ImageStoreService],
})
export class AnalysisModule {}
