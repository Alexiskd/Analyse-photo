import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { fabRefs } from './fab-ref-store';

const texte = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * Fabricant et référence saisis dans l'échelle de la clé (table « fabricant_references » de cleservia) : chaque scan
 * est rattaché à sa référence, et les scans d'une même référence sont regroupés quelle que soit la façon de l'écrire.
 */
@Controller('api/fab-references')
export class FabRefController {
  constructor() {
    void fabRefs.load();
  }

  /** Toutes les références saisies, avec leurs scans regroupés. */
  @Get()
  liste() {
    return fabRefs.liste();
  }

  /** Référence associée à un scan (null s'il n'en a pas). */
  @Get('scan/:id')
  async duScan(@Param('id', ParseUUIDPipe) id: string) {
    return { reference: await fabRefs.duScan(id) };
  }

  /** Associe un scan à body { fabricant, reference } (référence obligatoire, fabricant facultatif). */
  @Post('scan/:id')
  async associer(@Param('id', ParseUUIDPipe) id: string, @Body() b: { fabricant?: unknown; reference?: unknown }) {
    const reference = texte(b?.reference, 40);
    if (!/[\p{L}\p{N}]/u.test(reference)) throw new BadRequestException('Référence attendue (lettres ou chiffres).');
    return fabRefs.associer(id, texte(b?.fabricant, 60) || null, reference);
  }
}
