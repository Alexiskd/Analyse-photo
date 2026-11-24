import { Module } from '@nestjs/common';
import { AnalysisController } from './analysis.controller';
import { ImageStoreService } from './image-store.service';
import { ClaudeMarkersService } from './claude-markers.service';

@Module({
  controllers: [AnalysisController],
  providers: [ImageStoreService, ClaudeMarkersService],
})
export class AnalysisModule {}
