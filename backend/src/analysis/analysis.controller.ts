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
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ImageStoreService } from './image-store.service';
import { ClaudeMarkersService } from './claude-markers.service';
import { analyze, detectCoin } from './analysis.logic';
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
