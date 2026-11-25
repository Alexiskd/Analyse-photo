import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { Gray, glareAndDark, laplacianVariance, rgbToGray } from './vision';
import { Segmentation, alphaMask, keyFrame, segment } from './segmentation';
import { alignKey } from './align';
import { encryptJwt } from '../security/jwe';
import { randomQuadratic } from '../security/quadratic';
import { ScaleEnds, scaleFromEnds } from './scale-ends';
import { Palette, colorPalette } from './palette';
import { removeBackground, rotateMask } from './background-removal';
import { ColorPick, ColorSample, applyColorRemovals, sampleColor } from './color-removal';
import { GlobalStats } from './analysis.logic';
import { ImageInfo, Point } from './analysis.types';

// Mémoire limitée (offre Render gratuite : 512 Mo) : pas de cache libvips, un seul thread.
sharp.cache(false);
sharp.concurrency(1);

export type ImageFormat = 'jpeg' | 'png';

/** HEIC → RGBA (heic-decode, libheif en JavaScript : sans bibliothèque système). */
async function heicToRgba(buffer: Buffer): Promise<{ data: Uint8Array; width: number; height: number }> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const decodeHeic = require('heic-decode') as (o: { buffer: Uint8Array }) => Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
  const img = await decodeHeic({ buffer: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length) });
  return { data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.length), width: img.width, height: img.height };
}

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
  /** Masque alpha de la gomme locale (bg-eraser), aux dimensions de la photo. */
  alpha?: Uint8Array;
  /** Détourage local en cours (lancé à l'envoi, sans bloquer l'affichage de la photo). */
  pending?: Promise<void>;
  /** Erreur du détourage local (affichée à la place du détourage). */
  bgError?: string;
  /** Couleurs retirées du détourage (moteur de suppression de couleur), dans l'ordre. */
  colorPicks: ColorPick[];
  /** Masque final (gomme × couleurs retirées) de la version courante. */
  colorAlpha?: { version: number; alpha: Uint8Array; lastRemovedPx: number };
  palette?: Palette;
  /**
   * Jeton JWT chiffré (JWE) propre à la photo : coefficients a, b, c d'une équation du second degré tirée
   * au hasard ; ses racines réelles sont les facteurs des échelles X et Y. Les coefficients ne sortent jamais en clair.
   */
  factorsToken: string;
  /** Encodages déjà faits pour la version courante (affichage JPEG, détourage PNG) : renvoyés sans réencoder. */
  encoded?: { version: number; jpeg?: Buffer; cutout?: Buffer; mask?: Buffer };
}

/** Stockage en mémoire des photos décodées (RGB brut), limité aux plus récentes. */
@Injectable()
export class ImageStoreService {
  private readonly images = new Map<string, StoredImage>();
  private readonly maxImages = Number(process.env.MAX_IMAGES ?? 12);
  /** Côté le plus long conservé : les photos plus grandes sont réduites à l'ouverture. */
  private readonly maxEdge = Number(process.env.MAX_IMAGE_EDGE ?? 2000);
  /** Budget mémoire total des photos stockées (RGB + niveaux de gris). */
  private readonly maxBytes = Number(process.env.MAX_STORE_MB ?? 120) * 1024 * 1024;

  /** Décodage sharp : orientation EXIF, réduction à maxEdge, RGB sRGB brut. */
  private decode(input: Buffer | { data: Uint8Array; width: number; height: number }): Promise<{ data: Buffer; info: sharp.OutputInfo }> {
    const src = Buffer.isBuffer(input)
      ? sharp(input, { limitInputPixels: 120_000_000 }).rotate() // rotate() sans argument applique l'orientation EXIF
      : sharp(Buffer.from(input.data.buffer, input.data.byteOffset, input.data.length), { raw: { width: input.width, height: input.height, channels: 4 } });
    return src
      .resize(this.maxEdge, this.maxEdge, { fit: 'inside', withoutEnlargement: true })
      .removeAlpha()
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
  }

  async add(buffer: Buffer): Promise<ImageInfo> {
    let decoded: { data: Buffer; info: sharp.OutputInfo } | undefined;
    // HEIC (photo d'iPhone) : sharp précompilé ne lit que l'AVIF dans la famille HEIF ; décodé par heic-decode.
    const brand = buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp' ? buffer.toString('ascii', 8, 12) : '';
    const heic = /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand);
    let err: unknown;
    try {
      decoded = await this.decode(buffer);
    } catch (e) {
      err = e;
      if (heic) {
        try {
          decoded = await this.decode(await heicToRgba(buffer));
        } catch (e2) {
          err = e2;
        }
      }
    }
    if (!decoded) {
      console.warn(`[images] décodage impossible (${buffer.length} octets${brand ? `, ftyp ${brand}` : ''}) : ${err instanceof Error ? err.message : err}`);
      throw new BadRequestException(
        heic
          ? 'Image illisible : photo HEIC (iPhone) impossible à décoder. Choisissez « Le plus compatible » (JPEG) dans Réglages › Appareil photo › Formats.'
          : 'Image illisible : format non reconnu (JPEG, PNG, WebP ou HEIC attendus).',
      );
    }
    if (decoded.info.channels !== 3) throw new BadRequestException('Image illisible');
    const image: StoredImage = {
      id: randomUUID(),
      rgb: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.length),
      width: decoded.info.width,
      height: decoded.info.height,
      version: 1,
      touched: Date.now(),
      factorsToken: '',
      colorPicks: [],
    };
    // Nouvelle photo : nouvelle équation, chiffrée dans un jeton JWE (24 h).
    image.factorsToken = encryptJwt({ img: image.id, ...randomQuadratic(), iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 86400 });
    this.images.set(image.id, image);
    // Arrière-plan retiré par la gomme locale, après la réponse : la réponse part tout de suite (photo affichée),
    // les routes qui ont besoin du détourage attendent ready().
    this.startBackground(image);
    this.evict();
    return this.info(image);
  }

  /** Lance la gomme de fond locale sur la version courante de la photo. */
  private startBackground(image: StoredImage) {
    const { rgb, width, height } = image;
    image.bgError = undefined;
    image.pending = removeBackground(rgb, width, height)
      .then((alpha) => {
        if (image.rgb === rgb) image.alpha = alpha;
      })
      .catch((e: Error) => {
        if (image.rgb === rgb) image.bgError = e.message;
        console.warn(`[gomme] détourage impossible : ${e.message}`);
      })
      .finally(() => {
        if (image.rgb === rgb) image.pending = undefined;
      });
  }

  /** Attend la fin du détourage local de la photo (s'il est en cours). */
  async ready(id: string): Promise<void> {
    const image = this.images.get(id);
    while (image?.pending) await image.pending;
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
      background: image.alpha ? 'removed-ai' : image.pending ? 'pending' : image.colorPicks.length ? 'color' : 'error',
      colorRemovals: image.colorPicks.length,
      backgroundError: image.bgError,
      factorsToken: image.factorsToken,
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

  /** Cache d'encodage de la version courante de la photo (vidé à chaque nouvelle version). */
  private encodedOf(image: StoredImage) {
    if (image.encoded?.version !== image.version) image.encoded = { version: image.version };
    return image.encoded;
  }

  /**
   * Photo encodée : JPEG pour l'affichage (gardé en cache pour la version courante, l'URL versionnée est mise en
   * cache par le navigateur), PNG sans perte pour les sessions (non gardé).
   */
  async encode(id: string, format: ImageFormat): Promise<Buffer> {
    const image = this.get(id);
    if (format === 'jpeg') {
      const cache = this.encodedOf(image);
      if (cache.jpeg) return cache.jpeg;
      const version = image.version;
      const jpeg = await sharp(Buffer.from(image.rgb.buffer, image.rgb.byteOffset, image.rgb.length), {
        raw: { width: image.width, height: image.height, channels: 3 },
      }).jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer();
      if (image.version === version) this.encodedOf(image).jpeg = jpeg;
      return jpeg;
    }
    const pipeline = sharp(Buffer.from(image.rgb.buffer, image.rgb.byteOffset, image.rgb.length), {
      raw: { width: image.width, height: image.height, channels: 3 },
    });
    return format === 'png'
      ? pipeline.png({ compressionLevel: 6 }).toBuffer()
      : pipeline.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
  }

  /** Préchauffage : détourage calculé dès que la gomme a fini. */
  warm(id: string): void {
    void this.ready(id).then(() => {
      try {
        if (this.images.has(id)) this.segmentation(id);
      } catch {
        /* la requête suivante renverra l'erreur */
      }
    });
  }

  /**
   * Masque du détourage à la taille de travail (PNG gris + alpha, quelques Ko) : le navigateur l'applique
   * lui-même à la photo, au lieu de recevoir un PNG détouré de toute la photo.
   */
  async mask(id: string): Promise<{ png: Buffer; width: number; height: number }> {
    const image = this.get(id);
    const seg = this.segmentation(id);
    const enc = this.encodedOf(image);
    if (!enc.mask) {
      const version = image.version;
      const a = Buffer.from(alphaMask(seg));
      const png = await sharp(Buffer.alloc(a.length, 255), { raw: { width: seg.width, height: seg.height, channels: 1 } })
        .joinChannel(a, { raw: { width: seg.width, height: seg.height, channels: 1 } })
        .png({ compressionLevel: 9, palette: false })
        .toBuffer();
      if (image.version === version) this.encodedOf(image).mask = png;
      return { png, width: seg.width, height: seg.height };
    }
    return { png: enc.mask, width: seg.width, height: seg.height };
  }

  /** Détourage de la clé (calculé une fois par photo). */
  segmentation(id: string): Segmentation {
    const image = this.get(id);
    const alpha = this.finalAlpha(image);
    if (!alpha) {
      throw new UnprocessableEntityException(
        image.pending
          ? 'Détourage en cours : réessayez dans un instant.'
          : `Détourage impossible : ${image.bgError ?? 'aucun masque'} — utilisez « Supprimer une couleur » pour retirer le fond.`,
      );
    }
    image.seg ??= segment(alpha, image.width, image.height);
    return image.seg;
  }

  /**
   * Masque final : masque de la gomme locale (ou photo entière si la gomme a échoué et qu'une couleur a été retirée),
   * puis couleurs retirées, dans l'ordre. Gardé pour la version courante.
   */
  private finalAlpha(image: StoredImage): Uint8Array | undefined {
    if (!image.colorPicks.length) return image.alpha;
    if (image.colorAlpha?.version !== image.version) {
      const base = image.alpha ?? new Uint8Array(image.width * image.height).fill(255);
      const res = applyColorRemovals(base, image.rgb, image.width, image.height, image.colorPicks);
      image.colorAlpha = { version: image.version, alpha: res.alpha, lastRemovedPx: res.lastRemovedPx };
    }
    return image.colorAlpha.alpha;
  }

  /** Avant un changement de géométrie (alignement, rotation, échelle) : couleurs retirées intégrées au masque. */
  private bakeColors(image: StoredImage) {
    if (!image.colorPicks.length) return;
    image.alpha = this.finalAlpha(image);
    image.colorPicks = [];
    image.colorAlpha = undefined;
  }

  /** Couleur au point (médiane 9×9), pour l'aperçu de la pipette. */
  colorAt(id: string, point: Point): ColorSample {
    const image = this.get(id);
    if (point[0] < 0 || point[1] < 0 || point[0] >= image.width || point[1] >= image.height) throw new BadRequestException('Point hors de la photo.');
    return sampleColor(image.rgb, image.width, image.height, point);
  }

  /** Ajoute une couleur à retirer du détourage ; nouvelle version, détourage recalculé. */
  removeColor(id: string, pick: ColorPick): ImageInfo & { removedPx: number; color: ColorSample } {
    const image = this.get(id);
    image.colorPicks = [...image.colorPicks, pick];
    image.seg = image.palette = undefined;
    image.version++;
    this.finalAlpha(image);
    const removedPx = image.colorAlpha?.lastRemovedPx ?? 0;
    return { ...this.info(image), removedPx, color: sampleColor(image.rgb, image.width, image.height, pick.point) };
  }

  /** Annule la dernière couleur retirée (all = true : toutes). */
  undoColor(id: string, all = false): ImageInfo {
    const image = this.get(id);
    if (image.colorPicks.length) {
      image.colorPicks = all ? [] : image.colorPicks.slice(0, -1);
      image.colorAlpha = undefined;
      image.seg = image.palette = undefined;
      image.version++;
    }
    return this.info(image);
  }

  /** Palette couleur clé / ombre / fond et booléen « ombre présente » (calculée une fois par photo). */
  palette(id: string): Palette {
    const image = this.get(id);
    image.palette ??= colorPalette(image.rgb, image.width, image.height, this.segmentation(id));
    return image.palette;
  }

  /** Échelle cran de butée (ou tête) → pointe, accrochée au détourage. */
  scaleEnds(id: string, head: Point, tip: Point, start: 'tete' | 'butee' = 'tete'): ScaleEnds | null {
    const res = scaleFromEnds(this.segmentation(id), head, tip, null, start);
    if (res) res.engine = 'detourage';
    return res;
  }

  /** PNG détouré : photo d'origine avec fond transparent (mêmes dimensions, mêmes coordonnées). */
  async cutout(id: string, crop?: [number, number, number, number]): Promise<Buffer> {
    const image = this.get(id);
    // Détourage complet déjà encodé pour cette version : renvoyé tel quel (le recadré n'est pas gardé).
    if (!crop && this.encodedOf(image).cutout) return this.encodedOf(image).cutout!;
    const version = image.version;
    const seg = this.segmentation(id);
    // Détourage local : masque de travail agrandi.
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
        if (!crop) {
          if (image.version === version) this.encodedOf(image).cutout = png;
          return png;
        }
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
   * Alignement : dents au nord, lame horizontale (rotation libre, sans miroir),
   * recadrage autour de la clé. Le détourage, la palette, etc. sont recalculés sur l'image alignée.
   */
  align(id: string): { image: ImageInfo; angleDeg: number } {
    const image = this.get(id);
    this.bakeColors(image);
    const frame = keyFrame(this.segmentation(id));
    if (!frame) throw new UnprocessableEntityException('Alignement impossible : aucune clé détectée sur la photo.');
    const res = alignKey(image.rgb, image.width, image.height, frame, image.alpha);
    Object.assign(image, { rgb: res.rgb, width: res.width, height: res.height, alpha: res.alpha, version: image.version + 1 });
    image.gray = image.stats = image.seg = image.palette = undefined;
    return { image: this.info(image), angleDeg: res.angleDeg };
  }

  /**
   * Mise à l'échelle (facteur 0,25 à 4) : sert à mettre recto et verso à la même échelle à l'écran
   * (même longueur de clé en pixels). Détourage et analyses recalculés.
   */
  async resize(id: string, factor: number): Promise<ImageInfo> {
    if (!Number.isFinite(factor) || factor < 0.25 || factor > 4) throw new BadRequestException('Facteur invalide (0,25 à 4).');
    const image = this.get(id);
    this.bakeColors(image);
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
    image.gray = image.stats = image.seg = image.palette = undefined;
    return this.info(image);
  }

  /** Rotation de 90° (sens horaire ou antihoraire), même convention que cv2.rotate. */
  rotate(id: string, clockwise: boolean): ImageInfo {
    const image = this.get(id);
    this.bakeColors(image);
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
    image.gray = image.stats = image.seg = image.palette = undefined;
    return this.info(image);
  }

  private bytes(): number {
    let total = 0;
    for (const img of this.images.values())
      total += img.rgb.length + (img.gray?.data.length ?? 0) + (img.alpha?.length ?? 0) + (img.colorAlpha?.alpha.length ?? 0) + (img.encoded?.jpeg?.length ?? 0) + (img.encoded?.cutout?.length ?? 0) + 0;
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
