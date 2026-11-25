import { Module } from '@nestjs/common';
import { AnalysisController, MeasureController } from './analysis.controller';
import { IdentifyController } from './identify.controller';
import { CatalogController } from './catalog.controller';
import { CanvaController } from './canva.controller';
import { ImageStoreService } from './image-store.service';

@Module({
  controllers: [AnalysisController, MeasureController, IdentifyController, CatalogController, CanvaController],
  providers: [ImageStoreService],
})
export class AnalysisModule {}
