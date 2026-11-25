import { CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable, map } from 'rxjs';
import { encryptJwt } from './jwe';
import { getSession } from './session';

export const SESSION_HEADER = 'x-ap-session';

/**
 * Réponses JSON chiffrées : si la requête porte l'en-tête `x-ap-session` d'une session ouverte,
 * tout objet / tableau renvoyé par un contrôleur part sous la forme `{ "jwe": "<JWE compact>" }`
 * (A256GCM, clé de la session). Images, flux et erreurs restent inchangés ; sans session, JSON en clair.
 */
@Injectable()
export class JsonCryptoInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<Request>();
    const session = getSession(req.header(SESSION_HEADER));
    if (!session || req.path.startsWith('/api/secure/')) return next.handle();
    const res = ctx.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      map((body: unknown) => {
        if (body === null || typeof body !== 'object' || body instanceof StreamableFile || Buffer.isBuffer(body) || res.headersSent) return body;
        res.setHeader('x-ap-encrypted', 'jwe');
        return { jwe: encryptJwt({ d: body }, session.key) };
      }),
    );
  }
}
