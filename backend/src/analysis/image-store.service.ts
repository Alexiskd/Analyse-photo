import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { Gray, glareAndDark, laplacianVariance, rgbToGray } from './vision';
import { GlobalStats } from './analysis.logic';
import { ImageInfo } from './analysis.types';

interface StoredImage {
  id: string;
  rgb: Uint8Array;
  width: number;
  height: number;
  version: number;
  touched: number;
  gray?: Gray;
  stats?: GlobalStats;
  png?: Buffer;
}

/** Stockage en mémoire des photos décodées (RGB brut), limité aux plus récentes. */
@Injectable()
export class ImageStoreService {
  private readonly images = new Map<string, StoredImage>();
  private readonly maxImages = Number(process.env.MAX_IMAGES ?? 12);

  async add(buffer: Buffer): Promise<ImageInfo> {
    let decoded: { data: Buffer; info: sharp.OutputInfo };
    try {
      // rotate() sans argument applique l'orientation EXIF, comme cv2.imdecode(IMREAD_COLOR).
      decoded = await sharp(buffer, { limitInputPixels: 120_000_000 })
        .rotate()
        .removeAlpha()
        .toColourspace('srgb')
        .raw()
        .toBuffer({ resolveWithObject: true });
    } catch {
      throw new BadRequestException('Image illisible');
    }
    if (decoded.info.channels !== 3) throw new BadRequestException('Image illisible');
    const image: StoredImage = {
      id: randomUUID(),
      rgb: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.length),
      width: decoded.info.width,
      height: decoded.info.height,
      version: 1,
      touched: Date.now(),
    };
    this.images.set(image.id, image);
    this.evict();
    return this.info(image);
  }

  get(id: string): StoredImage {
    const image = this.images.get(id);
    if (!image) throw new NotFoundException('Photo inconnue ou expirée : rouvrez-la.');
    image.touched = Date.now();
    return image;
  }

  info(image: StoredImage): ImageInfo {
    return { id: image.id, width: image.width, height: image.height, version: image.version };
  }

  gray(id: string): Gray {
    const image = this.get(id);
    image.gray ??= rgbToGray(image.rgb, image.width, image.height);
    return image.gray;
  }

  stats(id: string): GlobalStats {
    const image = this.get(id);
    if (!image.stats) {
      const gray = this.gray(id);
      image.stats = { sharp: laplacianVariance(gray), ...glareAndDark(image.rgb, gray) };
    }
    return image.stats;
  }

  async png(id: string): Promise<{ data: Buffer; version: number }> {
    const image = this.get(id);
    image.png ??= await sharp(Buffer.from(image.rgb.buffer, image.rgb.byteOffset, image.rgb.length), {
      raw: { width: image.width, height: image.height, channels: 3 },
    })
      .png({ compressionLevel: 3 })
      .toBuffer();
    return { data: image.png, version: image.version };
  }

  /** Rotation de 90° (sens horaire ou antihoraire), même convention que cv2.rotate. */
  rotate(id: string, clockwise: boolean): ImageInfo {
    const image = this.get(id);
    const { width: w, height: h, rgb } = image;
    const out = new Uint8Array(rgb.length);
    const nw = h;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [nx, ny] = clockwise ? [h - 1 - y, x] : [y, w - 1 - x];
        const s = (y * w + x) * 3;
        const d = (ny * nw + nx) * 3;
        out[d] = rgb[s];
        out[d + 1] = rgb[s + 1];
        out[d + 2] = rgb[s + 2];
      }
    }
    Object.assign(image, { rgb: out, width: h, height: w, version: image.version + 1 });
    image.gray = image.stats = image.png = undefined;
    return this.info(image);
  }

  private evict() {
    while (this.images.size > this.maxImages) {
      let oldest: StoredImage | undefined;
      for (const img of this.images.values()) if (!oldest || img.touched < oldest.touched) oldest = img;
      if (!oldest) return;
      this.images.delete(oldest.id);
    }
  }
}
