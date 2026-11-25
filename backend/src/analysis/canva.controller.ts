import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CanvaError, authorizeUrl, canvaConfigured, exchangeCode } from './canva';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Adresse de retour OAuth : CANVA_REDIRECT_URI, sinon <origine>/api/canva/callback (à déclarer sur canva.dev). */
function redirectUri(req: Request): string {
  if (process.env.CANVA_REDIRECT_URI) return process.env.CANVA_REDIRECT_URI;
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0] ?? req.protocol;
  return `${proto}://${req.get('host')}/api/canva/callback`;
}

/**
 * Connexion du compte Canva (une seule fois) : /api/canva/connect → autorisation sur canva.com
 * → /api/canva/callback affiche le refresh token à copier dans CANVA_REFRESH_TOKEN (Render).
 */
@Controller('api/canva')
export class CanvaController {
  @Get('status')
  status() {
    return { configured: canvaConfigured(), provider: process.env.BG_PROVIDER || 'auto' };
  }

  @Get('connect')
  connect(@Req() req: Request, @Res() res: Response) {
    try {
      res.redirect(authorizeUrl(redirectUri(req)));
    } catch (e) {
      res.status(500).type('text/plain').send((e as Error).message);
    }
  }

  @Get('callback')
  async callback(@Req() req: Request, @Res() res: Response, @Query('code') code?: string, @Query('state') state?: string, @Query('error') error?: string) {
    res.type('html');
    if (error || !code || !state) return res.status(400).send(`<p>Connexion Canva refusée : ${esc(error ?? 'code manquant')}</p>`);
    try {
      const { refreshToken } = await exchangeCode(code, state, redirectUri(req));
      res.send(`<!doctype html><meta charset="utf-8"><title>Canva connecté</title>
<h1>Canva connecté</h1>
<p>Le Background Remover de Canva est actif jusqu'au prochain redémarrage du serveur.</p>
<p>Pour le garder, copiez ce jeton dans la variable <code>CANVA_REFRESH_TOKEN</code> du service Render :</p>
<textarea rows="4" cols="90" readonly onclick="this.select()">${esc(refreshToken)}</textarea>`);
    } catch (e) {
      res.status(e instanceof CanvaError && e.status ? e.status : 500).send(`<p>Échec de la connexion Canva : ${esc((e as Error).message)}</p>`);
    }
  }
}
