import { Module } from '@nestjs/common';
import { AnalysisController, MeasureController } from './analysis.controller';
import { IdentifyController } from './identification/identify.controller';
import { CatalogController } from './catalogue/catalog.controller';
import { BlanksController } from './references/blanks.controller';
import { LearningController } from './apprentissage/learning.controller';
import { ReferencesController } from './references/references.controller';
import { ImageStoreService } from './image-store.service';

@Module({
  controllers: [AnalysisController, MeasureController, IdentifyController, CatalogController, BlanksController, LearningController, ReferencesController],
  providers: [ImageStoreService],
})
export class AnalysisModule {}
