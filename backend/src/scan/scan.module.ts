import { Module } from '@nestjs/common';
import { ModeleService } from './modele.service';
import { ReferencesService } from './references.service';
import { ScanController } from './scan.controller';
import { ScanService } from './scan.service';

@Module({
  controllers: [ScanController],
  providers: [ScanService, ModeleService, ReferencesService],
})
export class ScanModule {}
