import { BadRequestException, Body, Controller, Get, HttpException, HttpStatus, Post, Query, Req, Res, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { QUESTIONS, cookieSession, hacher, lireCookie, lireJeton, mdpValide, nomValide, normaliserReponse, signerJeton, verifier, DUREE_SESSION_S } from './auth-crypto';
import { ADMIN_HACHE, ADMIN_NOM, authStore, type Utilisateur } from './auth-store';
import { abonnementActif, creerPaiement, lirePaiement, stripeDisponible } from './stripe';

/** Abonnement revérifié auprès de Stripe au plus une fois par jour, à la connexion. */
const VERIF_ABONNEMENT_MS = 24 * 3600 * 1000;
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
const base = (req: Request) => `${https(req) ? 'https' : 'http'}://${req.headers['x-forwarded-host'] ?? req.headers.host}`;

/** Questions affichées pour un nom inconnu : toujours les mêmes pour ce nom (on ne révèle pas qu'il n'existe pas). */
const questionsFactices = (nom: string) => {
  let h = 0;
  for (const c of nom.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return [0, 1, 2].map((i) => QUESTIONS[(h + i * 5) % QUESTIONS.length]);
};

/**
 * Connexion avant l'accès à l'app : inscription (nom d'utilisateur, mot de passe, trois questions personnelles, puis
 * abonnement Stripe de 89,99 € par mois), connexion (jeton JWT dans un cookie HttpOnly), mot de passe changé avec les
 * trois questions. Le compte « admin123 » n'a pas d'abonnement.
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

  @Post('inscription')
  async inscription(@Req() req: Request, @Body() b: { nom?: unknown; mdp?: unknown; questions?: unknown }): Promise<{ paiement: string }> {
    await authStore.prepare();
    limiter(req, 'inscription');
    if (!nomValide(b.nom)) throw new BadRequestException('Nom d’utilisateur : 3 à 32 caractères (lettres, chiffres, . _ -).');
    if (!mdpValide(b.mdp)) throw new BadRequestException('Mot de passe : 8 caractères au moins.');
    const qs = Array.isArray(b.questions) ? (b.questions as Array<{ q?: unknown; reponse?: unknown }>) : [];
    const choisies = qs.map((x) => String(x?.q ?? ''));
    if (qs.length !== 3 || new Set(choisies).size !== 3 || !choisies.every((q) => QUESTIONS.includes(q)) || !qs.every((x) => typeof x.reponse === 'string' && normaliserReponse(x.reponse).length >= 2))
      throw new BadRequestException('Choisissez trois questions différentes et répondez à chacune.');
    if (!stripeDisponible()) throw new ServiceUnavailableException('Paiement indisponible pour le moment : inscription impossible.');
    const questions = qs.map((x) => ({ q: String(x.q), r: hacher(normaliserReponse(String(x.reponse))) }));
    let u = await authStore.parNom(b.nom);
    if (u) {
      // Inscription reprise : même nom, paiement jamais fait, même mot de passe → nouveau lien de paiement.
      if (u.abonnement !== 'en_attente' || !verifier(b.mdp, u.mdp)) throw new BadRequestException('Ce nom d’utilisateur est déjà pris.');
      await authStore.modifier(u.id, { questions });
    } else u = await authStore.creer({ nom: b.nom, mdp: hacher(b.mdp), role: 'client', abonnement: 'en_attente', questions });
    return { paiement: await creerPaiement(u.id, u.nom, base(req)) };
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
    await this.verifierAbonnement(u);
    if (!this.acces(u)) {
      if (!stripeDisponible()) throw new ServiceUnavailableException('Abonnement inactif et paiement indisponible pour le moment.');
      // Abonnement à payer (ou à reprendre) : lien de paiement Stripe.
      throw new HttpException({ message: 'Abonnement à régler (89,99 € par mois).', paiement: await creerPaiement(u.id, u.nom, base(req)) }, HttpStatus.PAYMENT_REQUIRED);
    }
    res.setHeader('Set-Cookie', cookieSession(signerJeton({ sub: u.id, nom: u.nom, role: u.role }, authStore.cle, DUREE_SESSION_S), https(req)));
    return { nom: u.nom, role: u.role, abonnement: u.abonnement };
  }

  /** Retour de Stripe après paiement : abonnement activé, session ouverte, retour à l'app. */
  @Get('abonnement/retour')
  async retour(@Req() req: Request, @Res() res: Response, @Query('session_id') sessionId?: string) {
    await authStore.prepare();
    try {
      if (!sessionId) throw new Error('session absente');
      const p = await lirePaiement(sessionId);
      const u = p.utilisateur ? await authStore.parId(p.utilisateur) : null;
      if (!u || !p.paye) throw new Error('paiement non confirmé');
      await authStore.modifier(u.id, { abonnement: 'actif', stripeClient: p.client, stripeAbonnement: p.abonnement, abonnementVerifie: Date.now() });
      res.setHeader('Set-Cookie', cookieSession(signerJeton({ sub: u.id, nom: u.nom, role: u.role }, authStore.cle, DUREE_SESSION_S), https(req)));
      res.redirect(303, '/?abonnement=ok');
    } catch {
      res.redirect(303, '/?abonnement=erreur');
    }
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

  /** Abonnement actif revérifié auprès de Stripe (au plus une fois par jour) : arrêté → « expire ». */
  private async verifierAbonnement(u: Utilisateur) {
    if (u.abonnement !== 'actif' && u.abonnement !== 'expire') return;
    if (!u.stripeAbonnement || !stripeDisponible()) return;
    if (u.abonnementVerifie && Date.now() - u.abonnementVerifie < VERIF_ABONNEMENT_MS && u.abonnement === 'actif') return;
    try {
      const actif = await abonnementActif(u.stripeAbonnement);
      u.abonnement = actif ? 'actif' : 'expire';
      await authStore.modifier(u.id, { abonnement: u.abonnement, abonnementVerifie: Date.now() });
    } catch {
      /* Stripe injoignable : état connu gardé */
    }
  }
}
