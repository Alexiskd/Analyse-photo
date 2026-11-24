import { Module } from '@nestjs/common';
import { AnalysisController, MeasureController } from './analysis.controller';
import { IdentifyController } from './identify.controller';
import { ImageStoreService } from './image-store.service';
import { ClaudeMarkersService } from './claude-markers.service';

@Module({
  controllers: [AnalysisController, MeasureController, IdentifyController],
  providers: [ImageStoreService, ClaudeMarkersService],
})
export class AnalysisModule {}
