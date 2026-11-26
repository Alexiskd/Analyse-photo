import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Post, UnprocessableEntityException } from '@nestjs/common';
import { ImageStoreService } from '../image-store.service';
import { BlankMatch, RECOGNITION_MIN_SCORE, blankBase, blankSignature } from './blank-signature';

const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : undefined);

/** Reconnaissance d'ébauche par base locale (signature de forme apprise sur les clés identifiées). */
@Controller('api/blanks')
export class BlanksController {
  constructor(private readonly store: ImageStoreService) {}

  private async signatureOf(imageId: string) {
    await this.store.ready(imageId);
    const sig = blankSignature(this.store.segmentation(imageId), this.store.gray(imageId));
    if (!sig) throw new UnprocessableEntityException('Signature impossible : clé non détectée ou lame trop petite.');
    return sig;
  }

  /** Ébauches connues de la base. */
  @Get()
  list() {
    return blankBase.list();
  }

  /** Ébauches les plus ressemblantes à la clé de la photo. */
  @Get('match/:imageId')
  async match(@Param('imageId', ParseUUIDPipe) imageId: string): Promise<{ matches: BlankMatch[]; recognized: BlankMatch | null; minScore: number }> {
    const matches = await blankBase.match(await this.signatureOf(imageId));
    const top = matches[0] ?? null;
    return { matches, recognized: top && top.score >= RECOGNITION_MIN_SCORE ? top : null, minScore: RECOGNITION_MIN_SCORE };
  }

  /** Apprend l'ébauche de la photo : body { imageId, reference, brand?, face? }. */
  @Post('learn')
  async learn(@Body() body: { imageId?: string; reference?: string; brand?: string; face?: string }) {
    const ref = clean(body?.reference);
    if (!body?.imageId || !ref || !/^[\w .\-/]+$/.test(ref)) throw new BadRequestException('imageId et reference attendus.');
    const samples = await blankBase.learn(ref, clean(body.brand) ?? null, await this.signatureOf(body.imageId), body.face === 'verso' ? 'verso' : 'recto');
    return { reference: ref, samples };
  }

  @Delete(':reference')
  async remove(@Param('reference') reference: string) {
    if (!(await blankBase.remove(reference))) throw new NotFoundException('Ébauche inconnue.');
    return { removed: reference };
  }
}
