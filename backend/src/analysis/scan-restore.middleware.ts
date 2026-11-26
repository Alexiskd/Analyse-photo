import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ImageStoreService } from './image-store.service';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Avant chaque requête qui cite un scan (adresse ou corps JSON) : si le serveur ne l'a plus en mémoire
 * (redémarrage, mise en veille), il le relit depuis la base cleservia. Le navigateur n'a plus à renvoyer la photo.
 */
@Injectable()
export class ScanRestoreMiddleware implements NestMiddleware {
  constructor(private readonly store: ImageStoreService) {}

  async use(req: Request, _res: Response, next: NextFunction) {
    try {
      const body = req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? JSON.stringify(req.body) : '';
      const ids = new Set([...(req.originalUrl.match(UUID) ?? []), ...(body.match(UUID) ?? [])].map((s) => s.toLowerCase()));
      await Promise.all([...ids].slice(0, 4).map((id) => this.store.restore(id)));
    } catch {
      /* la route répondra elle-même « scan introuvable » */
    }
    next();
  }
}
