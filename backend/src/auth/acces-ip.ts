/**
 * Accès réservé à une liste d'adresses IP, lue dans la variable IP_AUTORISEES (séparées par des virgules).
 * Tout le reste (site, API, page de connexion) reçoit 403. Adresse du visiteur : CF-Connecting-IP (posée par le
 * proxy Cloudflare devant Render, que le visiteur ne peut pas imposer), sinon l'adresse vue par Express.
 */
import type { NextFunction, Request, Response } from 'express';

/** Adresse autorisée tant que IP_AUTORISEES n'est pas définie (celle de l'atelier). */
export const IP_PAR_DEFAUT = '90.127.137.6';

/** Adresse normalisée : préfixe IPv4 mappé en IPv6 retiré, minuscules. */
export const normaliserIp = (ip: string): string => ip.trim().toLowerCase().replace(/^::ffff:/, '');

export function ipsAutorisees(env: string | undefined = process.env.IP_AUTORISEES): Set<string> {
  return new Set((env?.trim() ? env : IP_PAR_DEFAUT).split(',').map(normaliserIp).filter(Boolean));
}

export function ipDuVisiteur(req: Pick<Request, 'headers' | 'ip'>): string {
  const cf = req.headers['cf-connecting-ip'];
  return normaliserIp((Array.isArray(cf) ? cf[0] : cf) ?? req.ip ?? '');
}

export function accesParIp(autorisees: Set<string> = ipsAutorisees()) {
  let dernierRefus = 0;
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = ipDuVisiteur(req);
    if (autorisees.has(ip)) return next();
    // Une ligne de journal par minute au plus : utile si l'adresse de la box change.
    if (Date.now() - dernierRefus > 60_000) {
      dernierRefus = Date.now();
      console.warn(`[accès] refusé pour ${ip || 'adresse inconnue'}.`);
    }
    res.status(403).type('text/plain; charset=utf-8').send('Accès refusé.');
  };
}
