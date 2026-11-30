import { horsLigne } from '../../hors-ligne';
import { Injectable, InternalServerErrorException, ServiceUnavailableException } from '@nestjs/common';

export const MAX_REMOVE_BG_BYTES = 10 * 1024 * 1024;

@Injectable()
export class BackgroundRemovalService {
  async removeBackground(file: Express.Multer.File): Promise<Buffer> {
    try {
      const { removeBackground } = await import('@imgly/background-removal-node');
      const blob = await removeBackground(file.buffer, {
        model: 'medium',
        output: { format: 'image/png', quality: 1 },
      });
      return Buffer.from(await blob.arrayBuffer());
    } catch (err) {
      return await this.rembgFallback(file, err);
    } finally {
      file.buffer = Buffer.alloc(0);
    }
  }

  private async rembgFallback(file: Express.Multer.File, cause: unknown): Promise<Buffer> {
    const base = horsLigne() ? undefined : process.env.REMBG_SERVICE_URL?.replace(/\/+$/, '');
    if (!base) {
      throw new InternalServerErrorException(
        `Détourage IA indisponible côté serveur : ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(file.buffer)]), file.originalname || 'image.png');
      const res = await fetch(`${base}/api/remove`, { method: 'POST', body: form });
      if (!res.ok) throw new Error(`rembg a répondu ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      throw new ServiceUnavailableException(`Service rembg indisponible : ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
