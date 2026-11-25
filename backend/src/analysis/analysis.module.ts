import { Module } from '@nestjs/common';
import { AnalysisController, MeasureController } from './analysis.controller';
import { IdentifyController } from './identify.controller';
import { CatalogController } from './catalog.controller';
import { ImageStoreService } from './image-store.service';

@Module({
  controllers: [AnalysisController, MeasureController, IdentifyController, CatalogController],
  providers: [ImageStoreService],
})
export class AnalysisModule {}
