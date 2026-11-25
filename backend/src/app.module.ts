import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'node:path';
import { AnalysisModule } from './analysis/analysis.module';
import { ConfigController } from './config.controller';
import { FactorsController } from './security/factors.controller';
import { SecureController } from './security/secure.controller';
import { JsonCryptoInterceptor } from './security/json-crypto.interceptor';

@Module({
  imports: [
    AnalysisModule,
    // En production, Nest sert aussi le frontend React compilé.
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', '..', 'frontend', 'dist'),
      exclude: ['/api/{*path}'],
    }),
  ],
  controllers: [ConfigController, FactorsController, SecureController],
  // Réponses JSON chiffrées (JWE) pour les clients ayant ouvert une session ECDH.
  providers: [{ provide: APP_INTERCEPTOR, useClass: JsonCryptoInterceptor }],
})
export class AppModule {}
