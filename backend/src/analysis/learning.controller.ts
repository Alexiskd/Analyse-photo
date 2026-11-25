import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { learning, Verdict } from './learning-store';

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Infos accompagnant un scan : 20 champs au plus, texte court, nombres et booléens seulement. */
function cleanInfo(info: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!info || typeof info !== 'object') return out;
  for (const [k, v] of Object.entries(info).slice(0, 20)) {
    if (!/^[\w]{1,40}$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 120);
    else if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/** Base d'apprentissage cleservia : état du perceptron d'ombre et avis de l'utilisateur sur le détourage. */
@Controller('api/learning')
export class LearningController {
  @Get()
  async info() {
    await learning.load();
    return learning.info();
  }

  /** Journal des derniers scans enregistrés dans cleservia (?limit=20, max 100). */
  @Get('photos')
  photos(@Query('limit') limit?: string) {
    return learning.recent(Number(limit) || 20);
  }

  /** Avis sur l'ombre d'une photo : body { verdict: 'ok' | 'ombre' (restée) | 'rogne' (clé rognée) }. */
  @Post(':imageId/feedback')
  async feedback(@Param('imageId', ParseUUIDPipe) imageId: string, @Body() body: { verdict?: string }) {
    const v = body?.verdict;
    if (v !== 'ok' && v !== 'ombre' && v !== 'rogne') throw new BadRequestException("verdict attendu : 'ok', 'ombre' ou 'rogne'.");
    return learning.feedback(imageId, v as Verdict);
  }

  /** Clé taillée ou ébauche (au moins un creux ?) : body = statistiques du profil dense ; enregistré et appris. */
  @Post(':imageId/kind')
  kind(
    @Param('imageId', ParseUUIDPipe) imageId: string,
    @Body() body: { creux?: number; depthMax?: number; depthStd?: number; nominal?: number; removedPercent?: number; info?: Record<string, unknown> },
  ) {
    return learning.kind(imageId, { creux: num(body?.creux), depthMax: num(body?.depthMax), depthStd: num(body?.depthStd), nominal: num(body?.nominal), removedPercent: num(body?.removedPercent) }, cleanInfo(body?.info));
  }
}
