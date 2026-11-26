import {
  BadRequestException,
  Controller,
  FileTypeValidator,
  MaxFileSizeValidator,
  ParseFilePipe,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { BackgroundRemovalService, MAX_REMOVE_BG_BYTES } from './background-removal.service';

const ALLOWED_TYPES = /^image\/(jpeg|png|webp)$/;

@Controller('api/images')
export class BackgroundRemovalController {
  constructor(private readonly removal: BackgroundRemovalService) {}

  @Post('remove-bg')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_REMOVE_BG_BYTES } }))
  async removeBg(
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: MAX_REMOVE_BG_BYTES }), new FileTypeValidator({ fileType: ALLOWED_TYPES })],
        exceptionFactory: (error: string) => new BadRequestException(error),
      }),
    )
    file: Express.Multer.File,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const png = await this.removal.removeBackground(file);
    res.set({
      'Content-Type': 'image/png',
      'Content-Disposition': 'attachment; filename="sans-fond.png"',
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(png, { type: 'image/png' });
  }
}
