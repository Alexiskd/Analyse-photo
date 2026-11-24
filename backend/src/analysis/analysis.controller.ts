import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UnprocessableEntityException,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ImageStoreService } from './image-store.service';
import { ClaudeMarkersService } from './claude-markers.service';
import { analyze, detectCoin } from './analysis.logic';
import { Blank, extractBlank } from './blank';
import { Bitting, readBitting } from './bitting';
import { AutoScale, MeasureOptions, autoScale, measure } from './measure';
import { Mat3, Pose, estimatePose } from './pose';
import { KeyFrame, keyFrame, snapMarker } from './segmentation';
import { ScaleEnds } from './scale-ends';
import { Palette } from './palette';
import { NdArray } from './claude-cutout';
import { AiMarkersResult, AnalyzeRequest, AnalyzeResult, DetectCoinResult, ImageInfo, Point } from './analysis.types';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v: unknown, field: string): number | null => {
  if (v === null || v === undefined) return null;
  if (!isNum(v)) throw new BadRequestException(`${field} invalide`);
  return v;
};
/** Lit mmPerPx / keyLengthMm (chaînes de requête ou champs multipart). */
function options(mmPerPx?: unknown, keyLengthMm?: unknown): MeasureOptions {
  const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(String(v).replace(',', '.')));
  return { mmPerPx: num(mmPerPx), keyLengthMm: num(keyLengthMm) };
}

const bool = (v: string) => !/^(false|0|non|no|off)$/i.test(v.trim());

const isPoint = (p: unknown): p is Point => Array.isArray(p) && p.length === 2 && isNum(p[0]) && isNum(p[1]);

function parseAnalyze(body: Record<string, unknown>): AnalyzeRequest {
  if (!body || typeof body !== 'object') throw new BadRequestException('Requête invalide');
  const pts = body.pts ?? [];
  if (!Array.isArray(pts) || pts.length > 2 || !pts.every(isPoint)) throw new BadRequestException('pts invalide');
  const str = (v: unknown, def: string) => (typeof v === 'string' ? v.slice(0, 300) : def);
  const count = body.annotationsCount ?? 0;
  if (!Number.isInteger(count) || (count as number) < 0) throw new BadRequestException('annotationsCount invalide');
  return {
    pts,
    diameter: numOrNull(body.diameter, 'diameter'),
    method: str(body.method, 'Non calibré'),
    autoDiameter: numOrNull(body.autoDiameter, 'autoDiameter'),
    manualDiameter: numOrNull(body.manualDiameter, 'manualDiameter'),
    coinConfidence: numOrNull(body.coinConfidence, 'coinConfidence'),
    perspectiveNote: str(body.perspectiveNote, 'Non évaluée'),
    annotationsCount: count as number,
    fileName: str(body.fileName, ''),
  };
}

/**
 * API de mesure en un appel : photo → échelle, dimensions et ébauche de la clé plate.
 * POST /api/measure (multipart : file, et en option mmPerPx ou keyLengthMm).
 */
@Controller('api/measure')
export class MeasureController {
  constructor(private readonly store: ImageStoreService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 80 * 1024 * 1024 } }))
  async measure(
    @UploadedFile() file?: Express.Multer.File,
    @Body() body: { mmPerPx?: string; keyLengthMm?: string; depthStepMm?: string } = {},
  ) {
    if (!file?.buffer?.length) throw new BadRequestException('Aucune photo reçue (champ « file »).');
    const image = await this.store.add(file.buffer);
    const res = measure(this.store.gray(image.id), this.store.segmentation(image.id), options(body?.mmPerPx, body?.keyLengthMm));
    if (!res.blank) throw new UnprocessableEntityException('Aucune clé détectée sur la photo.');
    const base = `/api/images/${image.id}`;
    return {
      image,
      scale: res.scale,
      dimensions: res.blank.dimensions,
      frame: res.blank.frame,
      bbox: res.blank.bbox,
      outline: res.blank.outline,
      bitting: readBitting(this.store.segmentation(image.id), {
        mmPerPx: res.scale.mmPerPx,
        depthStepMm: options(body?.depthStepMm).mmPerPx,
      }, this.store.gray(image.id)),
      links: {
        photo: base,
        cutout: `${base}/cutout`,
        blankPng: `${base}/blank/png`,
        blank: `${base}/blank`,
        scale: `${base}/scale`,
        bitting: `${base}/bitting`,
      },
    };
  }
}

@Controller('api/images')
export class AnalysisController {
  constructor(
    private readonly store: ImageStoreService,
    private readonly claude: ClaudeMarkersService,
  ) {}

  /** Repères IA : nuage de points (cuvettes, alvéoles, perçages) dans le cadre de l'échelle. */
  @Post(':id/ai-markers')
  aiMarkers(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { frame?: unknown; mmPerPx?: unknown; homography?: unknown } = {},
  ): Promise<AiMarkersResult> {
    const f = body?.frame as { origin?: unknown; u?: unknown; n?: unknown } | undefined;
    const frame = f && isPoint(f.origin) && isPoint(f.u) && isPoint(f.n) ? { origin: f.origin, u: f.u, n: f.n } : null;
    const mm = isNum(body?.mmPerPx) && body.mmPerPx > 0 && body.mmPerPx < 10 ? body.mmPerPx : null;
    const hm = Array.isArray(body?.homography) && body.homography.length === 9 && body.homography.every(isNum) ? (body.homography as Mat3) : null;
    return this.claude.detect(id, { frame, mmPerPx: mm, homography: hm });
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 80 * 1024 * 1024 } }))
  upload(@UploadedFile() file?: Express.Multer.File, @Body() body: { removeShadow?: string } = {}): Promise<ImageInfo> {
    if (!file?.buffer?.length) throw new BadRequestException('Aucune photo reçue');
    return this.store.add(file.buffer, body?.removeShadow === undefined ? undefined : bool(body.removeShadow));
  }

  /** Photo réduite en tableau équivalent numpy JSON : { shape: [h, w, 3], dtype: 'uint8', data }. */
  @Get(':id/ndarray')
  ndarray(@Param('id', ParseUUIDPipe) id: string, @Query('pixels') pixels?: string): NdArray {
    return this.store.ndarray(id, pixels ? Number(pixels) : undefined);
  }

  /** Détourage par l'API Claude (tableau numpy → masque numpy), affiné au pixel ; { reset: true } pour l'annuler. */
  @Post(':id/claude-cutout')
  claudeCutout(@Param('id', ParseUUIDPipe) id: string, @Body() body: { pixels?: unknown; reset?: unknown } = {}) {
    const pixels = typeof body?.pixels === 'number' ? body.pixels : undefined;
    return this.store.claudeCutout(id, pixels, body?.reset === true);
  }

  /** Palette couleur clé / ombre / fond et booléen « ombre présente ». */
  @Get(':id/palette')
  palette(@Param('id', ParseUUIDPipe) id: string): Palette {
    return this.store.palette(id);
  }

  /** Retrait de l'ombre portée (booléen) : le détourage est recalculé ; renvoie la nouvelle palette. */
  @Post(':id/shadow')
  shadow(@Param('id', ParseUUIDPipe) id: string, @Body() body: { remove?: unknown }): { image: ImageInfo; palette: Palette } {
    if (typeof body?.remove !== 'boolean') throw new BadRequestException('remove (booléen) attendu.');
    const image = this.store.setRemoveShadow(id, body.remove);
    return { image, palette: this.store.palette(id) };
  }

  @Get(':id')
  @Header('Cache-Control', 'private, max-age=3600')
  async image(@Param('id', ParseUUIDPipe) id: string, @Query('format') format?: string): Promise<StreamableFile> {
    const fmt = format === 'png' ? 'png' : 'jpeg';
    return new StreamableFile(await this.store.encode(id, fmt), { type: `image/${fmt}` });
  }

  @Get(':id/cutout')
  @Header('Cache-Control', 'private, max-age=3600')
  async cutout(@Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    return new StreamableFile(await this.store.cutout(id), { type: 'image/png' });
  }

  /** Axes X,Y de la clé (croix latine) : X sur le dos de la lame vers la pointe, Y perpendiculaire. */
  @Get(':id/key-frame')
  frame(@Param('id', ParseUUIDPipe) id: string): KeyFrame {
    const res = keyFrame(this.store.segmentation(id));
    if (!res) throw new UnprocessableEntityException('Aucune clé détectée sur la photo.');
    return res;
  }

  /**
   * Code de taille : profondeur de chaque coupe (de l'épaulement vers la pointe) et niveau.
   * Échelle : `mmPerPx` ou `keyLengthMm` ; pas du fabricant : `depthStepMm` (sinon pas estimé, niveaux relatifs).
   */
  @Get(':id/bitting')
  bitting(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('mmPerPx') mmPerPx?: string,
    @Query('keyLengthMm') keyLengthMm?: string,
    @Query('depthStepMm') depthStepMm?: string,
    @Query('stepSource') stepSource?: string,
  ): Bitting {
    const seg = this.store.segmentation(id);
    const scale = autoScale(this.store.gray(id), seg, options(mmPerPx, keyLengthMm));
    const res = readBitting(seg, {
      mmPerPx: scale.mmPerPx,
      depthStepMm: options(depthStepMm).mmPerPx,
      depthStepSource: stepSource === 'catalogue' ? 'catalogue' : 'client',
    }, this.store.gray(id));
    if (!res) throw new UnprocessableEntityException('Aucune clé détectée sur la photo.');
    return res;
  }

  /**
   * Ébauche de la clé plate : dimensions, contour, repère X,Y. Échelle : `mmPerPx` fourni,
   * sinon pièce de 2 € détectée automatiquement sur la photo, sinon aucune (valeurs en px seulement).
   */
  @Get(':id/blank')
  blank(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('mmPerPx') mmPerPx?: string,
    @Query('keyLengthMm') keyLengthMm?: string,
  ): Blank {
    const res = measure(this.store.gray(id), this.store.segmentation(id), options(mmPerPx, keyLengthMm)).blank;
    if (!res) throw new UnprocessableEntityException('Aucune clé détectée sur la photo.');
    return res;
  }

  /**
   * Position de la caméra par rapport à la clé (perspective) : cotes de lame en mm (catalogue),
   * ou mmPerPx (échelle saisie) ; focale « équivalent 24×36 » optionnelle (26 mm par défaut).
   */
  @Get(':id/pose')
  pose(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('bladeLengthMm') bladeLengthMm?: string,
    @Query('bladeWidthMm') bladeWidthMm?: string,
    @Query('mmPerPx') mmPerPx?: string,
    @Query('focal35') focal35?: string,
  ): Pose {
    const n = (v?: string) => (v === undefined || v === '' ? undefined : Number(v));
    const dims = { bladeLengthMm: n(bladeLengthMm), bladeWidthMm: n(bladeWidthMm), mmPerPx: n(mmPerPx) };
    for (const v of Object.values(dims)) if (v !== undefined && !(Number.isFinite(v) && v > 0 && v < 500)) throw new BadRequestException('Cote invalide');
    const f = n(focal35);
    const img = this.store.get(id);
    const res = estimatePose(this.store.segmentation(id), img.width, img.height, dims, f && f > 5 && f < 300 ? f : undefined);
    if (!res) throw new UnprocessableEntityException('Perspective non calculable : lame de la clé introuvable ou cotes manquantes.');
    return res;
  }

  /** Échelle automatique seule : mm/px fourni, sinon pièce de 2 € détectée, sinon longueur de clé fournie. */
  @Get(':id/scale')
  scale(@Param('id', ParseUUIDPipe) id: string, @Query('mmPerPx') mmPerPx?: string, @Query('keyLengthMm') keyLengthMm?: string): AutoScale {
    return autoScale(this.store.gray(id), this.store.segmentation(id), options(mmPerPx, keyLengthMm));
  }

  /** Ébauche détourée, recadrée sur la clé (PNG à fond transparent). */
  @Get(':id/blank/png')
  @Header('Cache-Control', 'private, max-age=3600')
  async blankPng(@Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    const res = extractBlank(this.store.segmentation(id), { mmPerPx: null, source: null, coinDiameterPx: null });
    if (!res) throw new UnprocessableEntityException('Aucune clé détectée sur la photo.');
    return new StreamableFile(await this.store.cutout(id, res.bbox), { type: 'image/png' });
  }


  /** Repère accroché au contour : perpendiculaire à la lame, d'un bord du métal à l'autre. */
  /**
   * Échelle posée comme un repère : appuis sur la tête puis sur la pointe de la clé. Renvoie le repère X
   * (tête = 0 → pointe), accroché aux extrémités réelles et collé au bord bas de la clé.
   */
  @Post(':id/scale-ends')
  scaleEnds(@Param('id', ParseUUIDPipe) id: string, @Body() body: { head?: unknown; tip?: unknown; start?: unknown }): ScaleEnds {
    if (!isPoint(body?.head) || !isPoint(body?.tip)) throw new BadRequestException('head et tip attendus : [x, y] en pixels.');
    const res = this.store.scaleEnds(id, body.head, body.tip, body?.start === 'butee' ? 'butee' : 'tete');
    if (!res) throw new UnprocessableEntityException('Échelle impossible : clé introuvable, ou tête et pointe trop proches.');
    return res;
  }

  @Post(':id/snap')
  snap(@Param('id', ParseUUIDPipe) id: string, @Body() body: { point?: unknown }): { segment: [Point, Point] } {
    if (!isPoint(body?.point)) throw new BadRequestException('point invalide');
    const res = snapMarker(this.store.segmentation(id), this.store.gray(id), body.point);
    if (!res) throw new UnprocessableEntityException('Aucun contour de clé sous ce point : cliquez sur la lame.');
    return { segment: res.segment };
  }

  /** Mise à l'échelle { factor } (recto et verso à la même échelle à l'écran). */
  @Post(':id/resize')
  resize(@Param('id', ParseUUIDPipe) id: string, @Body() body: { factor?: unknown }): Promise<ImageInfo> {
    if (typeof body?.factor !== 'number') throw new BadRequestException('factor (nombre) attendu.');
    return this.store.resize(id, body.factor);
  }

  /** Alignement : tête à l'ouest, pointe à l'est, lame horizontale, recadrage autour de la clé. */
  @Post(':id/align')
  align(@Param('id', ParseUUIDPipe) id: string): { image: ImageInfo; angleDeg: number } {
    return this.store.align(id);
  }

  @Post(':id/rotate')
  rotate(@Param('id', ParseUUIDPipe) id: string, @Body() body: { clockwise?: unknown }): ImageInfo {
    if (typeof body?.clockwise !== 'boolean') throw new BadRequestException('clockwise invalide');
    return this.store.rotate(id, body.clockwise);
  }

  @Post(':id/detect-coin')
  detect(@Param('id', ParseUUIDPipe) id: string): DetectCoinResult {
    return detectCoin(this.store.gray(id));
  }

  @Post(':id/analyze')
  analyze(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>): AnalyzeResult {
    const request = parseAnalyze(body);
    return analyze(this.store.gray(id), this.store.stats(id), request);
  }
}
