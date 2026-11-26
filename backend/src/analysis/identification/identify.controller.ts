import { BadRequestException, Body, Controller, Get, Param, Post, UnprocessableEntityException, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ImageStoreService } from '../image-store.service';
import { extractBlank } from '../references/blank';
import { catalogScale } from '../mesure/measure';
import { estimatePose } from '../mesure/pose';
import { KeyIdentification } from './identify';
import { readFace } from './ocr';
import { OcrWord, assembleIdentification } from './ocr-text';
import { CatalogResult, lookupBlank } from '../catalogue/catalog-lookup';
import { BlankMatch, RECOGNITION_MIN_SCORE, blankBase, blankSignature } from '../references/blank-signature';

const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : undefined);

/**
 * Identification de la clé (recto + verso) et calibrage X,Y automatique par les cotes catalogue
 * de l'ébauche (DOM de pages publiques), en perspective (position de la caméra). Textes lus par OCR local.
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

    // 1) Recto et verso enregistrés, détourés et mesurés (en pixels).
    const faces = await Promise.all([recto, verso].map(async (file) => {
      const added = await this.store.add(file.buffer);
      await this.store.ready(added.id);
      const image = this.store.info(this.store.get(added.id));
      const seg = this.store.segmentation(image.id);
      return { image, seg, measured: extractBlank(seg, { mmPerPx: null, source: null, coinDiameterPx: null }) };
    }));
    if (!faces[0].measured) throw new UnprocessableEntityException('Aucune clé détectée sur le recto.');

    // 2) Textes gravés : référence saisie, sinon lecture OCR locale des pixels (recto puis verso),
    //    remis dans l'ordre de la clé et triés en fabricants / références / autres.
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
    } else {
      const words: OcrWord[] = [];
      for (const [idx, f] of faces.entries()) {
        const img = this.store.get(f.image.id);
        try {
          words.push(...(await readFace({ face: idx === 0 ? 'recto' : 'verso', rgb: img.rgb, width: img.width, height: img.height, seg: f.seg })));
        } catch (e) {
          throw new UnprocessableEntityException(`Lecture OCR impossible : ${(e as Error).message}. Saisissez la référence gravée.`);
        }
      }
      identification = assembleIdentification(words);
    }

    // 2 bis) Reconnaissance par la base locale (signature de forme du recto) : sans référence lue,
    //       l'ébauche la plus ressemblante est proposée si sa ressemblance dépasse le seuil.
    const signatures = faces.map((f) => blankSignature(f.seg, this.store.gray(f.image.id)));
    const matches: BlankMatch[] = signatures[0] ? await blankBase.match(signatures[0]) : [];
    const recognized = matches[0] && matches[0].score >= RECOGNITION_MIN_SCORE ? matches[0] : null;
    if (!identification.references.length && recognized) {
      identification = {
        ...identification,
        references: [recognized.reference],
        name: recognized.reference,
        brand: identification.brand ?? recognized.brand,
        fabricants: identification.fabricants.length ? identification.fabricants : recognized.brand ? [recognized.brand] : [],
        note: `Ébauche reconnue par la base locale (ressemblance ${recognized.score} %).`,
      };
    }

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
    const found = !!catalog && !!(catalog.dimensions.bladeLengthMm || catalog.dimensions.keyLengthMm || catalog.dimensions.bladeWidthMm);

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

    // Apprentissage : ébauche connue (cotes trouvées ou référence saisie) → signatures recto et verso ajoutées à la base.
    const learnRef = found ? catalog!.reference : givenRef;
    let learned = 0;
    if (learnRef) {
      for (const [idx, sig] of signatures.entries()) {
        if (sig) learned = await blankBase.learn(learnRef, identification.brand ?? identification.fabricants[0] ?? null, sig, idx === 0 ? 'recto' : 'verso');
      }
    }

    return {
      /** true si les cotes de l'ébauche ont été trouvées (API ou DOM) ; sinon l'échelle doit être saisie. */
      found,
      identification,
      catalog,
      /** Base locale d'ébauches : ressemblances, ébauche reconnue, signatures apprises. */
      recognition: { matches, recognized, learned: learnRef ? { reference: learnRef, samples: learned } : null },
      faces: { recto: out[0], verso: out[1] },
      message: found
        ? `Ébauche ${catalog!.reference} trouvée (${catalog!.method === 'dom' ? 'pages publiques' : 'API'}) : repères X,Y posés sur le recto et le verso.`
        : identification.references.length
          ? `Ébauche introuvable (recherche DOM) : saisissez l'échelle manuellement.`
          : `Aucune référence lue sur l'ébauche : saisissez la référence gravée ou l'échelle manuellement.`,
    };
  }
}
