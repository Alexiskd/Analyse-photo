import { BadRequestException, Body, Controller, Get, Param, Post, UnprocessableEntityException, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ImageStoreService } from './image-store.service';
import { extractBlank } from './blank';
import { catalogScale } from './measure';
import { estimatePose } from './pose';
import { identifyKey, KeyIdentification } from './identify';
import { CatalogResult, lookupBlank } from './catalog-lookup';
import { hasClaudeKey } from './claude-client';

const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : undefined);

/**
 * Identification de la clé (recto + verso) et calibrage X,Y automatique par les cotes catalogue
 * de l'ébauche (DOM de pages publiques, sinon API Claude), en perspective (position de la caméra).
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

    // 1) Textes de l'ébauche (recto + verso) triés en fabricants / références : saisis, sinon lus par l'API Claude.
    let identification: KeyIdentification;
    if (givenRef) {
      const brand = clean(body?.brand) ?? null;
      identification = {
        texts: [{ text: givenRef, face: 'recto', kind: 'reference' }, ...(brand ? [{ text: brand, face: 'recto' as const, kind: 'fabricant' as const }] : [])],
        fabricants: brand ? [brand] : [],
        references: [givenRef],
        name: givenRef,
        brand,
        stampedText: [givenRef],
        candidates: [],
        cutSides: null,
        confidence: 1,
        note: 'Référence saisie.',
      };
    } else if (hasClaudeKey()) {
      identification = await identifyKey(recto.buffer, verso.buffer);
    } else {
      throw new UnprocessableEntityException('Lecture automatique du texte indisponible (CLAUDE_API_KEY absente) : saisissez la référence gravée sur la clé.');
    }

    // 2) Recto et verso enregistrés et mesurés (en pixels).
    const faces = await Promise.all([recto, verso].map(async (file) => {
      const image = await this.store.add(file.buffer);
      const seg = this.store.segmentation(image.id);
      return { image, seg, measured: extractBlank(seg, { mmPerPx: null, source: null, coinDiameterPx: null }) };
    }));
    if (!faces[0].measured) throw new UnprocessableEntityException('Aucune clé détectée sur le recto.');

    // 3) Cotes de l'ébauche par le module catalogue (DOM puis API), référence par référence.
    let catalog: CatalogResult | null = null;
    for (const ref of identification.references.slice(0, 3)) {
      const res = await lookupBlank(ref, identification.fabricants[0]);
      if (Object.keys(res.dimensions).length) {
        catalog = res;
        break;
      }
      catalog ??= res;
    }
    const found = !!catalog && Object.keys(catalog.dimensions).length > 0;

    // 4) Repère X,Y calibré sur chaque face : cote catalogue ÷ même cote mesurée sur cette face.
    const basisLabel = { lame: 'longueur de lame', longueur: 'longueur totale', largeur: 'largeur de lame' };
    const out = faces.map((f, idx) => {
      if (!f.measured) return { image: f.image, scale: null, blank: null, pose: null };
      const fromCatalog = found ? catalogScale(f.measured.dimensions, catalog!.dimensions) : null;
      const mmPerPx = fromCatalog?.mmPerPx ?? null;
      const blank = extractBlank(f.seg, { mmPerPx, source: mmPerPx ? 'client' : null, coinDiameterPx: null });
      // Position de la caméra (perspective) à partir du rectangle de la lame et des cotes catalogue.
      const pose = fromCatalog
        ? estimatePose(f.seg, f.image.width, f.image.height, { bladeLengthMm: catalog!.dimensions.bladeLengthMm, bladeWidthMm: catalog!.dimensions.bladeWidthMm, mmPerPx: fromCatalog.mmPerPx })
        : null;
      const face = idx === 0 ? 'Recto' : 'Verso';
      const message = fromCatalog
        ? `${face} : repère X,Y calibré par le catalogue (${basisLabel[fromCatalog.basis]} ${fromCatalog.catalogMm} mm) — ${(fromCatalog.mmPerPx * 1000).toFixed(1)} µm/px` +
          (pose ? ` ; caméra à ${pose.distanceMm} mm, inclinée de ${pose.tiltDeg}°.` : '.')
        : `${face} : ébauche introuvable — saisissez l'échelle manuellement.`;
      return {
        image: f.image,
        scale: { mmPerPx, source: fromCatalog ? 'catalogue' : null, basis: fromCatalog?.basis ?? null, message },
        blank,
        pose,
      };
    });

    return {
      /** true si les cotes de l'ébauche ont été trouvées (API ou DOM) ; sinon l'échelle doit être saisie. */
      found,
      identification,
      catalog,
      faces: { recto: out[0], verso: out[1] },
      message: found
        ? `Ébauche ${catalog!.reference} trouvée (${catalog!.method === 'dom' ? 'pages publiques' : 'API'}) : repères X,Y posés sur le recto et le verso.`
        : `Ébauche introuvable (API et recherche DOM) : saisissez l'échelle manuellement.`,
    };
  }
}
