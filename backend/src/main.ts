import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { ImageStoreService } from './analysis/image-store.service';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableCors({ exposedHeaders: ['x-ap-encrypted'] });
  // Captures d'écran des fiches catalogue (OCR) envoyées en data URL.
  app.useBodyParser('json', { limit: '15mb' });
  // Routes d'une photo (/api/images/:id/...) : attendent la fin du détourage remove.bg lancé à l'envoi.
  // La photo elle-même (GET /api/images/:id) part sans attendre.
  const store = app.get(ImageStoreService);
  app.use('/api/images/:id', (req: { params: { id: string }; path: string }, _res: unknown, next: (e?: unknown) => void) => {
    if (req.path === '/' || req.path === '') return next();
    store.ready(req.params.id).then(() => next(), next);
  });
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`Maison Bouvet — Analyse Photo : http://localhost:${port}`);
}
void bootstrap();
