import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { ImageStoreService } from './analysis/image-store.service';
import { exigerSession } from './auth/auth.middleware';
import { accesParIp } from './auth/acces-ip';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Accès réservé à l'adresse IP autorisée (IP_AUTORISEES, défaut 90.127.137.6) : site, API et connexion compris.
  app.set('trust proxy', 1);
  app.use(accesParIp());
  // CORS bloqué : seul le site lui-même appelle l'API (aucune autre origine, sauf celles de CORS_ORIGINS).
  app.enableCors({
    origin: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()) : false,
    allowedHeaders: ['Content-Type', 'Authorization', 'x-ap-session'],
    exposedHeaders: ['x-ap-encrypted'],
  });
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    next();
  });
  // Connexion avant tout accès à l'API (cookie de session JWT) ; la page de connexion reste ouverte.
  app.use(exigerSession);
  // Captures d'écran des fiches catalogue (OCR) envoyées en data URL.
  app.useBodyParser('json', { limit: '15mb' });
  // Routes d'une photo (/api/images/:id/...) : attendent la fin du détourage local lancé à l'envoi.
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
