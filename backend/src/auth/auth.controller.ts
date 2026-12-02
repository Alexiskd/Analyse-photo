import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpException, HttpStatus, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { QUESTIONS, cookieSession, hacher, lireCookie, lireJeton, mdpValide, nomValide, normaliserReponse, signerJeton, verifier, DUREE_SESSION_S } from './auth-crypto';
import { ADMIN_HACHE, ADMIN_NOM, authStore, type Utilisateur } from './auth-store';

/** Essais limités : 8 par quart d'heure et par adresse (connexion, questions, mot de passe oublié). */
const essais = new Map<string, number[]>();
function limiter(req: Request, action: string) {
  const k = `${action}:${req.ip}`;
  const t = Date.now();
  const liste = (essais.get(k) ?? []).filter((x) => t - x < 15 * 60 * 1000);
  if (liste.length >= 8) throw new HttpException('Trop d’essais : réessayez dans quelques minutes.', HttpStatus.TOO_MANY_REQUESTS);
  liste.push(t);
  essais.set(k, liste);
}

const https = (req: Request) => req.secure || String(req.headers['x-forwarded-proto'] ?? '').split(',')[0] === 'https';

/** Questions affichées pour un nom inconnu : toujours les mêmes pour ce nom (on ne révèle pas qu'il n'existe pas). */
const questionsFactices = (nom: string) => {
  let h = 0;
  for (const c of nom.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return [0, 1, 2].map((i) => QUESTIONS[(h + i * 5) % QUESTIONS.length]);
};

/**
 * Connexion avant l'accès à l'app (comptes existants seulement : l'inscription et la vente par abonnement Stripe sont
 * retirées) : connexion (jeton JWT dans un cookie HttpOnly), mot de passe changé avec les trois questions.
 */
@Controller('api/auth')
export class AuthController {
  @Get('questions')
  questions(): string[] {
    return QUESTIONS;
  }

  @Get('moi')
  async moi(@Req() req: Request): Promise<{ nom: string; role: string; abonnement: string }> {
    await authStore.prepare();
    const j = lireJeton(lireCookie(req.headers.cookie), authStore.cle);
    // Jeton admin : valable sans abonnement, même si la ligne en base manque.
    if (j?.role === 'admin' && j.nom === ADMIN_NOM) return { nom: ADMIN_NOM, role: 'admin', abonnement: 'admin' };
    const u = j ? await authStore.parId(j.sub) : null;
    if (!u || !this.acces(u)) throw new UnauthorizedException('Connexion requise.');
    return { nom: u.nom, role: u.role, abonnement: u.abonnement };
  }

  @Post('connexion')
  async connexion(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() b: { nom?: unknown; mdp?: unknown }) {
    await authStore.prepare();
    limiter(req, 'connexion');
    // Admin : jeton JWT délivré directement, sans validation d'abonnement ni de Stripe ; mot de passe par défaut (ou
    // ADMIN_PASSWORD) vérifié sans passer par la ligne en base.
    if (typeof b.nom === 'string' && b.nom.trim().toLowerCase() === ADMIN_NOM && typeof b.mdp === 'string') {
      const ok = process.env.ADMIN_PASSWORD ? b.mdp === process.env.ADMIN_PASSWORD || verifier(b.mdp, ADMIN_HACHE) : verifier(b.mdp, ADMIN_HACHE);
      if (!ok) {
        console.warn(`[auth] connexion ${ADMIN_NOM} refusée (mot de passe de ${b.mdp.length} caractères).`);
        throw new UnauthorizedException('Nom d’utilisateur ou mot de passe incorrect.');
      }
      const id = authStore.adminId ?? 'admin';
      res.setHeader('Set-Cookie', cookieSession(signerJeton({ sub: id, nom: ADMIN_NOM, role: 'admin' }, authStore.cle, DUREE_SESSION_S), https(req)));
      return { nom: ADMIN_NOM, role: 'admin', abonnement: 'admin' };
    }
    const u = typeof b.nom === 'string' ? await authStore.parNom(b.nom) : null;
    if (!u || typeof b.mdp !== 'string' || !verifier(b.mdp, u.mdp)) throw new UnauthorizedException('Nom d’utilisateur ou mot de passe incorrect.');
    if (!this.acces(u)) throw new ForbiddenException('Compte inactif.');
    res.setHeader('Set-Cookie', cookieSession(signerJeton({ sub: u.id, nom: u.nom, role: u.role }, authStore.cle, DUREE_SESSION_S), https(req)));
    return { nom: u.nom, role: u.role, abonnement: u.abonnement };
  }

  @Post('deconnexion')
  deconnexion(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Set-Cookie', cookieSession(null, https(req)));
    return { ok: true };
  }

  /** Les trois questions personnelles d'un utilisateur (mot de passe oublié ou à changer). */
  @Post('questions-utilisateur')
  async questionsUtilisateur(@Req() req: Request, @Body() b: { nom?: unknown }): Promise<{ questions: string[] }> {
    await authStore.prepare();
    limiter(req, 'questions');
    if (!nomValide(b.nom)) throw new BadRequestException('Nom d’utilisateur invalide.');
    const u = await authStore.parNom(b.nom);
    return { questions: u && u.questions.length === 3 ? u.questions.map((x) => x.q) : questionsFactices(b.nom) };
  }

  /** Nouveau mot de passe, accordé si les trois réponses sont justes. */
  @Post('mot-de-passe')
  async motDePasse(@Req() req: Request, @Body() b: { nom?: unknown; reponses?: unknown; nouveau?: unknown }) {
    await authStore.prepare();
    limiter(req, 'mot-de-passe');
    if (!mdpValide(b.nouveau)) throw new BadRequestException('Nouveau mot de passe : 8 caractères au moins.');
    const rep = Array.isArray(b.reponses) ? b.reponses.map((x) => normaliserReponse(String(x ?? ''))) : [];
    const u = typeof b.nom === 'string' ? await authStore.parNom(b.nom) : null;
    const justes = !!u && u.questions.length === 3 && rep.length === 3 && u.questions.every((x, i) => verifier(rep[i], x.r));
    if (!u || !justes) throw new UnauthorizedException('Réponses incorrectes.');
    await authStore.modifier(u.id, { mdp: hacher(b.nouveau) });
    return { ok: true };
  }

  private acces(u: Utilisateur) {
    return u.role === 'admin' || u.abonnement === 'admin' || u.abonnement === 'actif';
  }
}
