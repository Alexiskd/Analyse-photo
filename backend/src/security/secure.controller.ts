import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import { openSession } from './session';

/** Ouverture d'une session chiffrée (ECDH P-256) : les réponses JSON suivantes arrivent en JWE. */
@Controller('api/secure')
export class SecureController {
  @Post('handshake')
  handshake(@Body() body: { publicKey?: unknown }) {
    if (typeof body?.publicKey !== 'string') throw new BadRequestException('publicKey (base64url, P-256 brute) attendue.');
    try {
      return openSession(Buffer.from(body.publicKey, 'base64url'));
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Clé publique invalide');
    }
  }
}
