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
import { COIN_MM, analyze, detectCoin } from './analysis.logic';
import { Blank, BlankScale, extractBlank } from './blank';
import { KeyFrame, keyFrame, snapMarker } from './segmentation';
import { AiMarkersResult, AnalyzeRequest, AnalyzeResult, DetectCoinResult, ImageInfo, Point } from './analysis.types';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v: unknown, field: string): number | null => {
  if (v === null || v === undefined) return null;
  if (!isNum(v)) throw new BadRequestException(`${field} invalide`);
  return v;
};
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

@Controller('api/images')
export class AnalysisController {
  constructor(
    private readonly store: ImageStoreService,
    private readonly claude: ClaudeMarkersService,
  ) {}

  @Post(':id/ai-markers')
  aiMarkers(@Param('id', ParseUUIDPipe) id: string): Promise<AiMarkersResult> {
    return this.claude.detect(id);
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 80 * 1024 * 1024 } }))
  upload(@UploadedFile() file?: Express.Multer.File): Promise<ImageInfo> {
    if (!file?.buffer?.length) throw new BadRequestException('Aucune photo reçue');
    return this.store.add(file.buffer);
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
   * Ébauche de la clé plate : dimensions, contour, repère X,Y. Échelle : `mmPerPx` fourni,
   * sinon pièce de 2 € détectée automatiquement sur la photo, sinon aucune (valeurs en px seulement).
   */
  @Get(':id/blank')
  blank(@Param('id', ParseUUIDPipe) id: string, @Query('mmPerPx') mmPerPx?: string): Blank {
    const res = extractBlank(this.store.segmentation(id), this.scaleFor(id, mmPerPx));
    if (!res) throw new UnprocessableEntityException('Aucune clé détectée sur la photo.');
    return res;
  }

  /** Ébauche détourée, recadrée sur la clé (PNG à fond transparent). */
  @Get(':id/blank/png')
  @Header('Cache-Control', 'private, max-age=3600')
  async blankPng(@Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    const res = extractBlank(this.store.segmentation(id), { mmPerPx: null, source: null, coinDiameterPx: null });
    if (!res) throw new UnprocessableEntityException('Aucune clé détectée sur la photo.');
    return new StreamableFile(await this.store.cutout(id, res.bbox), { type: 'image/png' });
  }

  private scaleFor(id: string, mmPerPx?: string): BlankScale {
    const given = mmPerPx !== undefined ? Number(mmPerPx) : NaN;
    if (Number.isFinite(given) && given > 0 && given < 10) return { mmPerPx: given, source: 'client', coinDiameterPx: null };
    const coin = detectCoin(this.store.gray(id));
    if (coin.status === 'ok' && coin.diameter) return { mmPerPx: COIN_MM / coin.diameter, source: 'piece', coinDiameterPx: coin.diameter };
    return { mmPerPx: null, source: null, coinDiameterPx: null };
  }

  /** Repère accroché au contour : perpendiculaire à la lame, d'un bord du métal à l'autre. */
  @Post(':id/snap')
  snap(@Param('id', ParseUUIDPipe) id: string, @Body() body: { point?: unknown }): { segment: [Point, Point] } {
    if (!isPoint(body?.point)) throw new BadRequestException('point invalide');
    const res = snapMarker(this.store.segmentation(id), this.store.gray(id), body.point);
    if (!res) throw new UnprocessableEntityException('Aucun contour de clé sous ce point : cliquez sur la lame.');
    return { segment: res.segment };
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
