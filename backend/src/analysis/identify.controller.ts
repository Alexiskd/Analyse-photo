import { BadRequestException, Body, Controller, Get, Param, Post, UnprocessableEntityException, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ImageStoreService } from './image-store.service';
import { extractBlank } from './blank';
import { autoScale, catalogScale } from './measure';
import { identifyKey, KeyIdentification } from './identify';
import { lookupBlank } from './catalog-lookup';
import { hasClaudeKey } from './claude-client';

const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : undefined);

/**
 * Identification de la clé (recto + verso) et calibrage X,Y automatique par les cotes catalogue
 * de l'ébauche (DOM de pages publiques, sinon API Claude), avec la pièce de 2 € comme contrôle.
 */
@Controller('api')
export class IdentifyController {
  constructor(private readonly store: ImageStoreService) {}

  /** Cotes publiques d'une ébauche à partir de sa référence. */
  @Get('catalog/:reference')
  catalog(@Param('reference') reference: string) {
    const ref = clean(reference);
    if (!ref || !/^[\w .\-/]+$/.test(ref)) throw new BadRequestException('Référence invalide');
    return lookupBlank(ref);
  }

  @Post('identify')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'recto', maxCount: 1 },
        { name: 'verso', maxCount: 1 },
      ],
      { limits: { fileSize: 80 * 1024 * 1024 } },
    ),
  )
  async identify(
    @UploadedFiles() files: { recto?: Express.Multer.File[]; verso?: Express.Multer.File[] } = {},
    @Body() body: { reference?: string; brand?: string } = {},
  ) {
    const recto = files?.recto?.[0];
    const verso = files?.verso?.[0];
    if (!recto?.buffer?.length || !verso?.buffer?.length) throw new BadRequestException('Envoyez le recto et le verso de la clé (champs « recto » et « verso »).');
    const givenRef = clean(body?.reference);

    // 1) Nom de la clé : référence saisie, sinon lecture du marquage (recto + verso) par l'API Claude.
    let identification: KeyIdentification;
    if (givenRef) {
      identification = { name: givenRef, brand: clean(body?.brand) ?? null, stampedText: [], candidates: [], cutSides: null, confidence: 1, note: 'Référence saisie.' };
    } else if (hasClaudeKey()) {
      identification = await identifyKey(recto.buffer, verso.buffer);
    } else {
      throw new UnprocessableEntityException('Lecture automatique du nom indisponible (CLAUDE_API_KEY absente) : saisissez la référence gravée sur la clé.');
    }

    // 2) Photo de travail = recto ; ébauche mesurée en pixels.
    const image = await this.store.add(recto.buffer);
    const seg = this.store.segmentation(image.id);
    const gray = this.store.gray(image.id);
    const measured = extractBlank(seg, { mmPerPx: null, source: null, coinDiameterPx: null });
    if (!measured) throw new UnprocessableEntityException('Aucune clé détectée sur le recto.');

    // 3) Cotes catalogue de l'ébauche (DOM, puis API) → échelle ; pièce de 2 € en contrôle.
    const catalog = identification.name ? await lookupBlank(identification.name, identification.brand ?? undefined) : null;
    const fromCatalog = catalog ? catalogScale(measured.dimensions, catalog.dimensions) : null;
    const coin = autoScale(gray, seg);
    const coinMmPerPx = coin.source === 'piece' ? coin.mmPerPx : null;
    const mmPerPx = fromCatalog?.mmPerPx ?? coinMmPerPx;
    const ecartPct = fromCatalog && coinMmPerPx ? Math.round((Math.abs(fromCatalog.mmPerPx - coinMmPerPx) / coinMmPerPx) * 1000) / 10 : null;
    const blank = extractBlank(seg, { mmPerPx, source: fromCatalog ? 'client' : coinMmPerPx ? 'piece' : null, coinDiameterPx: coin.coin?.diameterPx ?? null });

    const basisLabel = { lame: 'longueur de lame', longueur: 'longueur totale', largeur: 'largeur de lame' };
    const message = fromCatalog
      ? `Calibrage X,Y par le catalogue (${basisLabel[fromCatalog.basis]} ${fromCatalog.catalogMm} mm) : ${(fromCatalog.mmPerPx * 1000).toFixed(1)} µm/px` +
        (ecartPct !== null ? ` ; écart avec la pièce de 2 € : ${ecartPct} %.` : '.')
      : coinMmPerPx
        ? `Cotes catalogue introuvables : calibrage par la pièce de 2 € (${(coinMmPerPx * 1000).toFixed(1)} µm/px).`
        : 'Aucune échelle : cotes catalogue introuvables et pas de pièce de 2 € sur le recto.';

    return {
      image,
      identification,
      catalog,
      scale: {
        mmPerPx,
        source: fromCatalog ? 'catalogue' : coinMmPerPx ? 'piece' : null,
        basis: fromCatalog?.basis ?? null,
        coinMmPerPx,
        ecartPct,
        message,
      },
      blank,
    };
  }
}
