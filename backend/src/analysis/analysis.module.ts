import { Module } from '@nestjs/common';
import { AnalysisController, MeasureController } from './analysis.controller';
import { IdentifyController } from './identify.controller';
import { CatalogController } from './catalog.controller';
import { BlanksController } from './blanks.controller';
import { LearningController } from './learning.controller';
import { ReferencesController } from './references.controller';
import { ImageStoreService } from './image-store.service';

@Module({
  controllers: [AnalysisController, MeasureController, IdentifyController, CatalogController, BlanksController, LearningController, ReferencesController],
  providers: [ImageStoreService],
})
export class AnalysisModule {}
