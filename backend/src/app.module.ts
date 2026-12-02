import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'node:path';
import { AuthModule } from './auth/auth.module';
import { CatalogueModule } from './catalogue/catalogue.module';
import { DbModule } from './db/db.module';
import { RapportModule } from './rapport/rapport.module';
import { ScanModule } from './scan/scan.module';

@Module({
  imports: [
    DbModule,
    AuthModule,
    ScanModule,
    CatalogueModule,
    RapportModule,
    // Le même service Render sert l'API et le site React compilé (backend/dist/backend/src → frontend/dist).
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', '..', '..', '..', 'frontend', 'dist'),
      exclude: ['/api/{*path}'],
    }),
  ],
})
export class AppModule {}
