import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import { decryptJwt } from './jwe';
import { Quadratic, rootFactors } from './quadratic';

/** Facteurs d'échelle X / Y d'une photo, à partir de son jeton chiffré (les coefficients restent côté serveur). */
@Controller('api/factors')
export class FactorsController {
  @Post('resolve')
  resolve(@Body() body: { token?: unknown }): { x: number; y: number } {
    if (typeof body?.token !== 'string') throw new BadRequestException('token (JWE) attendu.');
    let q: Quadratic;
    try {
      q = decryptJwt<Quadratic>(body.token);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Jeton invalide');
    }
    const f = rootFactors(q);
    if (!f) throw new BadRequestException('Équation sans racines réelles.');
    return f;
  }
}
