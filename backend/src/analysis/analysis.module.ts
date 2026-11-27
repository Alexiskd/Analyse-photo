import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AnalysisController, MeasureController, MarquageController } from './analysis.controller';
import { IdentifyController } from './identification/identify.controller';
import { CatalogController } from './catalogue/catalog.controller';
import { BlanksController } from './references/blanks.controller';
import { LearningController } from './apprentissage/learning.controller';
import { ReferencesController } from './references/references.controller';
import { ImageStoreService } from './image-store.service';
import { ScanRestoreMiddleware } from './scan-restore.middleware';
import { BackgroundRemovalModule } from './background-removal/background-removal.module';

@Module({
  imports: [BackgroundRemovalModule],
  controllers: [AnalysisController, MarquageController, MeasureController, IdentifyController, CatalogController, BlanksController, LearningController, ReferencesController],
  providers: [ImageStoreService],
})
export class AnalysisModule implements NestModule {
  /** Scans relus depuis cleservia avant les routes qui les utilisent (photos, mesures, références, ébauches). */
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(ScanRestoreMiddleware).forRoutes(AnalysisController, ReferencesController, BlanksController);
  }
}
