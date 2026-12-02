import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { accesParIp } from './auth/acces-ip';

async function demarrer(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Derrière le proxy de Render : l'adresse du visiteur et le HTTPS se lisent dans les en-têtes du proxy.
  app.set('trust proxy', 1);
  // Accès réservé aux adresses de IP_AUTORISEES : site, API et page de connexion compris.
  app.use(accesParIp());
  // CORS fermé : aucun appel à enableCors, seul le site lui-même (même origine) peut appeler l'API.
  // Un scan porte sa photo redressée (JPEG en data URL).
  app.useBodyParser('json', { limit: '9mb' });
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`Cléservia Scan : http://localhost:${port}`);
}

void demarrer();
