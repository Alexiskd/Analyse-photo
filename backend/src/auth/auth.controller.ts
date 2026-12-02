import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, HttpStatus, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Session } from '../../../shared/types';
import { ipDuVisiteur } from './acces-ip';
import { Public, SessionCourante } from './auth.guard';
import { AuthService } from './auth.service';
import { cookieSession, mdpValide } from './crypto';

const https = (req: Request): boolean => req.secure || String(req.headers['x-forwarded-proto'] ?? '').split(',')[0] === 'https';

/** Connexion des comptes existants. Pas d'inscription, pas de paiement. */
@Controller('api/auth')
export class AuthController {
  /** Essais limités : 8 par quart d'heure, par action et par adresse. */
  private readonly essais = new Map<string, number[]>();

  constructor(private readonly auth: AuthService) {}

  private limiter(req: Request, action: string): void {
    const cle = `${action}:${ipDuVisiteur(req)}`;
    const maintenant = Date.now();
    const recents = (this.essais.get(cle) ?? []).filter((t) => maintenant - t < 15 * 60 * 1000);
    if (recents.length >= 8) throw new HttpException('Trop d’essais : réessaie dans quelques minutes.', HttpStatus.TOO_MANY_REQUESTS);
    this.essais.set(cle, [...recents, maintenant]);
  }

  @Get('moi')
  moi(@SessionCourante() session: Session): Session {
    return session;
  }

  @Public()
  @Post('connexion')
  @HttpCode(200)
  async connexion(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() b: { nom?: unknown; mdp?: unknown }): Promise<Session> {
    this.limiter(req, 'connexion');
    const r = await this.auth.connecter(b?.nom, b?.mdp);
    if (!r) throw new UnauthorizedException('Nom d’utilisateur ou mot de passe incorrect.');
    res.setHeader('Set-Cookie', cookieSession(r.jeton, https(req)));
    return r.session;
  }

  @Public()
  @Post('deconnexion')
  @HttpCode(200)
  deconnexion(@Req() req: Request, @Res({ passthrough: true }) res: Response): { ok: true } {
    res.setHeader('Set-Cookie', cookieSession(null, https(req)));
    return { ok: true };
  }

  /** Mot de passe oublié, étape 1 : les trois questions personnelles du compte. */
  @Public()
  @Post('questions')
  @HttpCode(200)
  async questions(@Req() req: Request, @Body() b: { nom?: unknown }): Promise<{ questions: string[] }> {
    this.limiter(req, 'questions');
    if (typeof b?.nom !== 'string' || !b.nom.trim()) throw new BadRequestException('Nom d’utilisateur requis.');
    return { questions: await this.auth.questions(b.nom) };
  }

  /** Mot de passe oublié, étape 2 : nouveau mot de passe si les trois réponses sont justes. */
  @Public()
  @Post('mot-de-passe')
  @HttpCode(200)
  async motDePasse(@Req() req: Request, @Body() b: { nom?: unknown; reponses?: unknown; nouveau?: unknown }): Promise<{ ok: true }> {
    this.limiter(req, 'mot-de-passe');
    if (!mdpValide(b?.nouveau)) throw new BadRequestException('Nouveau mot de passe : 8 caractères au moins.');
    if (!(await this.auth.changerMotDePasse(b.nom, b.reponses, b.nouveau))) throw new UnauthorizedException('Réponses incorrectes.');
    return { ok: true };
  }
}
