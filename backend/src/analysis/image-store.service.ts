import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { Gray, glareAndDark, laplacianVariance, rgbToGray } from './vision';
import { Segmentation, alphaMask, alphaToWork, keyFrame, segment, workChannels, workGray } from './segmentation';
import { alignKey } from './align';
import { NdArray, claudeMask, djangoMask, djangoUrl, gridFilter, maskToNdArray, refineMask, toNdArray } from './claude-cutout';
import { eraseBackground } from './bg-eraser';
import { textureCutFromSeeds } from './texture';
import { ScaleEnds, metalAlongLine, scaleFromEnds } from './scale-ends';
import { Palette, colorPalette } from './palette';
import { removeBackground, rotateMask } from './background-removal';
import { GlobalStats } from './analysis.logic';
import { ImageInfo, Point } from './analysis.types';

// Mémoire limitée (offre Render gratuite : 512 Mo) : pas de cache libvips, un seul thread.
sharp.cache(false);
sharp.concurrency(1);

export type ImageFormat = 'jpeg' | 'png';

interface StoredImage {
  id: string;
  rgb: Uint8Array;
  width: number;
  height: number;
  version: number;
  touched: number;
  gray?: Gray;
  stats?: GlobalStats;
  seg?: Segmentation;
  /** Masque alpha IA (rembg), aux dimensions de la photo ; absent = détourage local. */
  alpha?: Uint8Array;
  /** Retirer l'ombre portée du détourage si elle est présente (booléen, défaut : true). */
  removeShadow: boolean;
  palette?: Palette;
  /** Détourage par l'API Claude (masque numpy affiné), prioritaire sur rembg et la gomme locale. */
  claudeSeg?: Segmentation;
}

/** Stockage en mémoire des photos décodées (RGB brut), limité aux plus récentes. */
@Injectable()
export class ImageStoreService {
  private readonly images = new Map<string, StoredImage>();
  private readonly maxImages = Number(process.env.MAX_IMAGES ?? 12);
  /** Côté le plus long conservé : les photos plus grandes sont réduites à l'ouverture. */
  private readonly maxEdge = Number(process.env.MAX_IMAGE_EDGE ?? 3000);
  /** Budget mémoire total des photos stockées (RGB + niveaux de gris). */
  private readonly maxBytes = Number(process.env.MAX_STORE_MB ?? 120) * 1024 * 1024;

  async add(buffer: Buffer, removeShadow = process.env.REMOVE_SHADOW !== '0'): Promise<ImageInfo> {
    let decoded: { data: Buffer; info: sharp.OutputInfo };
    try {
      // rotate() sans argument applique l'orientation EXIF, comme cv2.imdecode(IMREAD_COLOR).
      decoded = await sharp(buffer, { limitInputPixels: 120_000_000 })
        .rotate()
        .resize(this.maxEdge, this.maxEdge, { fit: 'inside', withoutEnlargement: true })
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
      removeShadow,
    };
    // Arrière-plan retiré automatiquement dès le chargement (rembg, comme remove.bg).
    image.alpha = (await removeBackground(image.rgb, image.width, image.height)) ?? undefined;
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
    return {
      id: image.id,
      width: image.width,
      height: image.height,
      version: image.version,
      background: image.claudeSeg ? 'claude' : image.alpha ? 'removed-ai' : 'local',
      removeShadow: image.removeShadow,
      shadow: image.seg?.shadow ? { present: image.seg.shadow.present, removed: image.seg.shadow.removed } : undefined,
      filters: (image.claudeSeg ?? image.seg)?.filters,
    };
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

  /** Photo encodée à la demande (non mise en cache) : JPEG pour l'affichage, PNG sans perte pour les sessions. */
  async encode(id: string, format: ImageFormat): Promise<Buffer> {
    const image = this.get(id);
    const pipeline = sharp(Buffer.from(image.rgb.buffer, image.rgb.byteOffset, image.rgb.length), {
      raw: { width: image.width, height: image.height, channels: 3 },
    });
    return format === 'png'
      ? pipeline.png({ compressionLevel: 6 }).toBuffer()
      : pipeline.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
  }

  /** Détourage de la clé (calculé une fois par photo). */
  segmentation(id: string): Segmentation {
    const image = this.get(id);
    if (image.claudeSeg) return image.claudeSeg;
    // Masque rembg (s'il existe) = filtre IA des trois filtres (IA, texture, palette).
    const aiMask = image.alpha ? alphaToWork(image.alpha, image.width, image.height) : null;
    image.seg ??= segment(image.rgb, image.width, image.height, { removeShadow: image.removeShadow, aiMask });
    return image.seg;
  }

  /** Palette couleur clé / ombre / fond et booléen « ombre présente » (calculée une fois par photo). */
  palette(id: string): Palette {
    const image = this.get(id);
    image.palette ??= colorPalette(image.rgb, image.width, image.height, this.segmentation(id));
    return image.palette;
  }

  /**
   * Échelle tête → pointe : extrémités accrochées à la séparation entre la texture du métal (apprise sur
   * la ligne cliquée) et celle du fond ; repli sur le détourage si la texture ne sépare pas.
   */
  scaleEnds(id: string, head: Point, tip: Point, start: 'tete' | 'butee' = 'tete'): ScaleEnds | null {
    const image = this.get(id);
    const seg = this.segmentation(id);
    const { scale, gray } = workGray(image.rgb, image.width, image.height);
    const channels = workChannels(image.rgb, image.width, image.height, scale);
    const er = eraseBackground(channels, gray);
    const metal = metalAlongLine((seeds) => textureCutFromSeeds(channels, gray, er.bgAt, seeds), gray.width, gray.height, scale, head, tip);
    const res = scaleFromEnds(seg, head, tip, metal, start);
    if (res) res.engine = metal ? 'texture' : 'detourage';
    return res;
  }

  /** Tableau équivalent numpy [h, w, 3] de la photo réduite (h × w ≤ pixels, 400 par défaut). */
  ndarray(id: string, pixels?: number): NdArray {
    const image = this.get(id);
    return toNdArray(image.rgb, image.width, image.height, pixels);
  }

  /**
   * Détourage par l'API Claude : tableau numpy → masque numpy, affiné au pixel par la gomme locale.
   * reset = true revient au détourage précédent (rembg ou gomme locale).
   */
  async claudeCutout(id: string, pixels?: number, reset = false): Promise<{ image: ImageInfo; engine?: 'django' | 'javascript'; input?: number[]; mask?: NdArray; filter?: NdArray; note?: string }> {
    const image = this.get(id);
    if (reset) {
      if (image.claudeSeg) {
        image.claudeSeg = image.palette = undefined;
        image.version++;
      }
      return { image: this.info(image) };
    }
    // Service Django (numpy) si DJANGO_CUTOUT_URL est défini, sinon même calcul en JavaScript.
    let gh: number, gw: number, mask: Uint8Array, note: string, input: number[];
    const engine = djangoUrl() ? 'django' : 'javascript';
    if (engine === 'django') {
      ({ mask, gh, gw, note, input } = await djangoMask(image.rgb, image.width, image.height, pixels));
    } else {
      const array = toNdArray(image.rgb, image.width, image.height, pixels);
      [gh, gw] = array.shape;
      input = array.shape;
      ({ mask, note } = await claudeMask(array));
    }
    const { scale, gray } = workGray(image.rgb, image.width, image.height);
    const fine = eraseBackground(workChannels(image.rgb, image.width, image.height, scale), gray);
    const refined = refineMask(mask, gh, gw, fine.mask, fine.gray.width, fine.gray.height);
    // Masque Claude affiné = filtre IA ; fusion avec les filtres texture et palette.
    const seg = segment(image.rgb, image.width, image.height, { removeShadow: image.removeShadow, aiMask: refined });
    if (!seg.components.length) throw new BadRequestException('Masque Claude sans clé exploitable.');
    image.claudeSeg = seg;
    image.palette = undefined;
    image.version++;
    return { image: this.info(image), engine, input, mask: maskToNdArray(mask, gh, gw), filter: maskToNdArray(gridFilter(mask, gh, gw).filter, gh, gw), note };
  }

  /** Active ou désactive le retrait de l'ombre : le détourage est recalculé. */
  setRemoveShadow(id: string, remove: boolean): ImageInfo {
    const image = this.get(id);
    if (image.removeShadow !== remove) {
      image.removeShadow = remove;
      image.seg = image.palette = image.claudeSeg = undefined;
      // Nouveau détourage : nouvelle version (le PNG détouré et les repères calculés sont relus).
      image.version++;
    }
    this.segmentation(id);
    return this.info(image);
  }

  /** PNG détouré : photo d'origine avec fond transparent (mêmes dimensions, mêmes coordonnées). */
  async cutout(id: string, crop?: [number, number, number, number]): Promise<Buffer> {
    const image = this.get(id);
    const seg = this.segmentation(id);
    // Détourage fusionné (trois filtres : IA, texture, palette) : masque de travail agrandi.
    const alpha = await sharp(Buffer.from(alphaMask(seg)), { raw: { width: seg.width, height: seg.height, channels: 1 } })
      .resize(image.width, image.height, { fit: 'fill', kernel: 'linear' })
      .extractChannel(0) // sharp renvoie sinon 3 canaux : le masque alpha doit n'en avoir qu'un
      .raw()
      .toBuffer();
    return sharp(Buffer.from(image.rgb.buffer, image.rgb.byteOffset, image.rgb.length), {
      raw: { width: image.width, height: image.height, channels: 3 },
    })
      .joinChannel(alpha, { raw: { width: image.width, height: image.height, channels: 1 } })
      .png({ compressionLevel: 6 })
      .toBuffer()
      .then((png) => {
        if (!crop) return png;
        // Recadrage sur la clé, avec une marge de 2 %.
        const m = Math.round(Math.max(image.width, image.height) * 0.02);
        const left = Math.max(0, crop[0] - m);
        const top = Math.max(0, crop[1] - m);
        const width = Math.min(image.width - left, crop[2] + 2 * m);
        const height = Math.min(image.height - top, crop[3] + 2 * m);
        return sharp(png).extract({ left, top, width, height }).png({ compressionLevel: 6 }).toBuffer();
      });
  }

  /**
   * Alignement : tête à l'ouest, pointe à l'est, lame horizontale (rotation libre, sans miroir),
   * recadrage autour de la clé. Le détourage, la palette, etc. sont recalculés sur l'image alignée.
   */
  align(id: string): { image: ImageInfo; angleDeg: number } {
    const image = this.get(id);
    const frame = keyFrame(this.segmentation(id));
    if (!frame) throw new UnprocessableEntityException('Alignement impossible : aucune clé détectée sur la photo.');
    const res = alignKey(image.rgb, image.width, image.height, frame, image.alpha);
    Object.assign(image, { rgb: res.rgb, width: res.width, height: res.height, alpha: res.alpha, version: image.version + 1 });
    image.gray = image.stats = image.seg = image.palette = image.claudeSeg = undefined;
    return { image: this.info(image), angleDeg: res.angleDeg };
  }

  /**
   * Mise à l'échelle (facteur 0,25 à 4) : sert à mettre recto et verso à la même échelle à l'écran
   * (même longueur de clé en pixels). Détourage et analyses recalculés.
   */
  async resize(id: string, factor: number): Promise<ImageInfo> {
    if (!Number.isFinite(factor) || factor < 0.25 || factor > 4) throw new BadRequestException('Facteur invalide (0,25 à 4).');
    const image = this.get(id);
    const width = Math.max(1, Math.round(image.width * factor));
    const height = Math.max(1, Math.round(image.height * factor));
    const raw = (data: Uint8Array, channels: 1 | 3) =>
      sharp(Buffer.from(data.buffer, data.byteOffset, data.length), { raw: { width: image.width, height: image.height, channels } })
        .resize(width, height, { fit: 'fill', kernel: factor < 1 ? 'lanczos3' : 'cubic' })
        .raw()
        .toBuffer();
    const rgb = await raw(image.rgb, 3);
    const alpha = image.alpha ? await raw(image.alpha, 1) : undefined;
    Object.assign(image, {
      rgb: new Uint8Array(rgb.buffer, rgb.byteOffset, rgb.length),
      alpha: alpha ? new Uint8Array(alpha.buffer, alpha.byteOffset, alpha.length) : undefined,
      width,
      height,
      version: image.version + 1,
    });
    image.gray = image.stats = image.seg = image.palette = image.claudeSeg = undefined;
    return this.info(image);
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
    const alpha = image.alpha ? rotateMask(image.alpha, w, h, clockwise) : undefined;
    Object.assign(image, { rgb: out, width: h, height: w, version: image.version + 1, alpha });
    image.gray = image.stats = image.seg = image.palette = image.claudeSeg = undefined;
    return this.info(image);
  }

  private bytes(): number {
    let total = 0;
    for (const img of this.images.values()) total += img.rgb.length + (img.gray?.data.length ?? 0) + (img.alpha?.length ?? 0);
    return total;
  }

  /** Retire les photos les moins récemment utilisées (la plus récente est toujours gardée). */
  private evict() {
    while (this.images.size > 1 && (this.images.size > this.maxImages || this.bytes() > this.maxBytes)) {
      let oldest: StoredImage | undefined;
      for (const img of this.images.values()) if (!oldest || img.touched < oldest.touched) oldest = img;
      if (!oldest) return;
      this.images.delete(oldest.id);
    }
  }
}
