import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableCors({ exposedHeaders: ['x-ap-encrypted'] });
  // Captures d'écran des fiches catalogue (OCR) envoyées en data URL.
  app.useBodyParser('json', { limit: '15mb' });
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`Maison Bouvet — Analyse Photo : http://localhost:${port}`);
}
void bootstrap();
