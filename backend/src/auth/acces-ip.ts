/**
 * Accès réservé à une liste d'adresses IP (IP_AUTORISEES, séparées par des virgules ; défaut : 90.127.137.6). Tout le
 * reste (site, API, connexion) reçoit 403. Adresse du visiteur : CF-Connecting-IP (posée par le proxy Cloudflare devant
 * Render, que le visiteur ne peut pas imposer), sinon l'adresse vue par Express (trust proxy).
 */
import type { NextFunction, Request, Response } from 'express';

export const IP_PAR_DEFAUT = '90.127.137.6';

/** Adresse normalisée : préfixe IPv4 mappé en IPv6 retiré, minuscules. */
export const normaliserIp = (ip: string) => ip.trim().toLowerCase().replace(/^::ffff:/, '');

export function ipsAutorisees(env = process.env.IP_AUTORISEES): Set<string> {
  return new Set((env ?? IP_PAR_DEFAUT).split(',').map(normaliserIp).filter(Boolean));
}

/** Adresse du visiteur. */
export function ipDuVisiteur(req: Pick<Request, 'headers' | 'ip'>): string {
  const cf = req.headers['cf-connecting-ip'];
  return normaliserIp((Array.isArray(cf) ? cf[0] : cf) ?? req.ip ?? '');
}

let dernierRefus = 0;

export function accesParIp(autorisees = ipsAutorisees()) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = ipDuVisiteur(req);
    if (autorisees.has(ip)) return next();
    // Journal limité (une ligne par minute) : utile si l'adresse de la box change.
    if (Date.now() - dernierRefus > 60_000) {
      dernierRefus = Date.now();
      console.warn(`[accès] refusé pour ${ip || 'adresse inconnue'} (autorisées : ${[...autorisees].join(', ')}).`);
    }
    res.status(403).type('text/plain; charset=utf-8').send('Accès refusé.');
  };
}
