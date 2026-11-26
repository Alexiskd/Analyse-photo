import { BadRequestException, Body, Controller, Get, Headers, Post, UnauthorizedException } from '@nestjs/common';
import { CATALOG_SOURCES, rankSources, searchPageUrl } from './catalog-sources';
import { addContribution, sanitizeDimensions } from './catalog-lookup';
import { ocrCatalog } from './catalog-ocr';
import { decryptJwt, encryptJwt } from '../../security/jwe';

const REF = /^[\w .\-/]{1,40}$/;
const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : undefined);

/** Jeton de contribution (JWE, 12 h) : seule l'app (et l'extension qu'elle a reliée) peut enrichir le cache. */
function checkToken(token: string | undefined) {
  if (!token) throw new UnauthorizedException('Jeton de contribution manquant.');
  try {
    const p = decryptJwt<{ scope?: string }>(token.replace(/^Bearer\s+/i, ''));
    if (p.scope !== 'catalog-contrib') throw new Error('portée');
  } catch {
    throw new UnauthorizedException('Jeton de contribution invalide ou expiré.');
  }
}

/**
 * Catalogues d'ébauches : liste des sources, jeton de contribution, cotes relevées par l'extension
 * navigateur (DOM ou API interceptée dans l'onglet de l'utilisateur), l'addon mitmproxy ou l'OCR d'écran.
 */
@Controller('api/catalogs')
export class CatalogController {
  @Get('sources')
  sources() {
    return CATALOG_SOURCES.map((s) => ({ id: s.id, name: s.name, domains: s.domains }));
  }

  /** Pages à ouvrir pour une référence (catalogues classés par pertinence). */
  @Post('plan')
  plan(@Body() body: { reference?: unknown; brand?: unknown }) {
    const ref = clean(body?.reference);
    if (!ref || !REF.test(ref)) throw new BadRequestException('Référence invalide');
    return rankSources(ref, clean(body?.brand)).map((s) => ({ id: s.id, name: s.name, url: searchPageUrl(s, ref) }));
  }

  @Post('token')
  token() {
    const now = Math.floor(Date.now() / 1000);
    return { token: encryptJwt({ scope: 'catalog-contrib', iat: now, exp: now + 12 * 3600 }), expiresIn: 12 * 3600 };
  }

  @Post('contribute')
  contribute(
    @Headers('authorization') auth: string | undefined,
    @Body() body: { reference?: unknown; brand?: unknown; dimensions?: unknown; url?: unknown; method?: unknown },
  ) {
    checkToken(auth);
    const reference = clean(body?.reference);
    if (!reference || !REF.test(reference)) throw new BadRequestException('Référence invalide');
    const dimensions = sanitizeDimensions(body?.dimensions);
    if (!Object.keys(dimensions).length) throw new BadRequestException('Aucune cote plausible.');
    const url = typeof body?.url === 'string' && /^https?:\/\//.test(body.url) ? body.url.slice(0, 500) : undefined;
    const method = body?.method === 'proxy' ? 'proxy' : body?.method === 'ocr' ? 'ocr' : 'extension';
    return addContribution({ reference, brand: clean(body?.brand), dimensions, url, method });
  }

  /** Capture d'écran (data URL PNG/JPEG) d'une fiche catalogue → OCR local → cotes. */
  @Post('ocr')
  async ocr(
    @Headers('authorization') auth: string | undefined,
    @Body() body: { reference?: unknown; brand?: unknown; image?: unknown; url?: unknown; save?: unknown },
  ) {
    checkToken(auth);
    const reference = clean(body?.reference);
    if (!reference || !REF.test(reference)) throw new BadRequestException('Référence invalide');
    const m = typeof body?.image === 'string' ? body.image.match(/^data:image\/(png|jpeg|webp);base64,(.+)$/) : null;
    if (!m) throw new BadRequestException('Capture attendue (data URL PNG / JPEG / WebP).');
    const res = await ocrCatalog(Buffer.from(m[2], 'base64'), reference);
    if (body?.save !== false && res.mentionsReference && Object.keys(res.dimensions).length) {
      const url = typeof body?.url === 'string' && /^https?:\/\//.test(body.url) ? body.url.slice(0, 500) : undefined;
      addContribution({ reference, brand: clean(body?.brand), dimensions: res.dimensions, url, method: 'ocr' });
    }
    return res;
  }
}
