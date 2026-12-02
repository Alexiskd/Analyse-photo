import { type CanActivate, type ExecutionContext, Injectable, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Session } from '../../../shared/types';
import { AuthService } from './auth.service';
import { lireCookie } from './crypto';

const PUBLIC = 'route-publique';
/** Route ouverte sans session (la page de connexion et le mot de passe oublié). */
export const Public = () => SetMetadata(PUBLIC, true);

type RequeteAvecSession = Request & { session?: Session };

/** Toute l'API exige une session (cookie JWT httpOnly), sauf les routes marquées @Public(). */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<RequeteAvecSession>();
    const session = this.auth.session(lireCookie(req.headers.cookie));
    if (!session) throw new UnauthorizedException('Connexion requise.');
    req.session = session;
    return true;
  }
}

/** Session de l'utilisateur connecté, dans un contrôleur. */
export const SessionCourante = createParamDecorator((_: unknown, ctx: ExecutionContext): Session => {
  return ctx.switchToHttp().getRequest<RequeteAvecSession>().session as Session;
});
