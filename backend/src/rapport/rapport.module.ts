import { Module } from '@nestjs/common';
import { RapportController } from './rapport.controller';
import { RapportService } from './rapport.service';

@Module({ controllers: [RapportController], providers: [RapportService] })
export class RapportModule {}
