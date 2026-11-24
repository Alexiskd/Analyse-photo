import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'node:path';
import { AnalysisModule } from './analysis/analysis.module';

@Module({
  imports: [
    AnalysisModule,
    // En production, Nest sert aussi le frontend React compilé.
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', '..', 'frontend', 'dist'),
      exclude: ['/api/{*path}'],
    }),
  ],
})
export class AppModule {}
