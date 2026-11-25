import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { learning, Verdict } from './learning-store';

/** Base d'apprentissage cleservia : état du perceptron d'ombre et avis de l'utilisateur sur le détourage. */
@Controller('api/learning')
export class LearningController {
  @Get()
  async info() {
    await learning.load();
    return learning.info();
  }

  /** Avis sur l'ombre d'une photo : body { verdict: 'ok' | 'ombre' (restée) | 'rogne' (clé rognée) }. */
  @Post(':imageId/feedback')
  async feedback(@Param('imageId', ParseUUIDPipe) imageId: string, @Body() body: { verdict?: string }) {
    const v = body?.verdict;
    if (v !== 'ok' && v !== 'ombre' && v !== 'rogne') throw new BadRequestException("verdict attendu : 'ok', 'ombre' ou 'rogne'.");
    return learning.feedback(imageId, v as Verdict);
  }
}
