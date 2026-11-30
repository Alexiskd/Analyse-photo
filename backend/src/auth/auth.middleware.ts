import type { NextFunction, Request, Response } from 'express';
import { lireCookie, lireJeton } from './auth-crypto';
import { authStore } from './auth-store';

/** Routes ouvertes sans session : la connexion elle-même, et l'extension Chrome des catalogues (jeton à elle). */
const OUVERTES = [/^\/api\/auth(\/|$)/, /^\/api\/catalogs\/(contribute|ocr)$/];

/** Toute l'API demande une session (cookie JWT valide) ; le site (fichiers statiques) reste servi pour la page de connexion. */
export function exigerSession(req: Request, res: Response, next: NextFunction) {
  const chemin = req.originalUrl.split('?')[0];
  if (!chemin.startsWith('/api') || OUVERTES.some((r) => r.test(chemin)) || req.method === 'OPTIONS') return next();
  authStore
    .prepare()
    .then(() => {
      if (lireJeton(lireCookie(req.headers.cookie), authStore.cle)) return next();
      res.status(401).json({ statusCode: 401, message: 'Connexion requise.' });
    })
    .catch(next);
}
