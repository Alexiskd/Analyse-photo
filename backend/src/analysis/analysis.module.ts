import { Module } from '@nestjs/common';
import { AnalysisController } from './analysis.controller';
import { ImageStoreService } from './image-store.service';

@Module({
  controllers: [AnalysisController],
  providers: [ImageStoreService],
})
export class AnalysisModule {}
