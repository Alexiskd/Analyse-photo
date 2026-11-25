import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'node:path';
import { AnalysisModule } from './analysis/analysis.module';
import { ConfigController } from './config.controller';
import { FactorsController } from './security/factors.controller';

@Module({
  imports: [
    AnalysisModule,
    // En production, Nest sert aussi le frontend React compilé.
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', '..', 'frontend', 'dist'),
      exclude: ['/api/{*path}'],
    }),
  ],
  controllers: [ConfigController, FactorsController],
})
export class AppModule {}
