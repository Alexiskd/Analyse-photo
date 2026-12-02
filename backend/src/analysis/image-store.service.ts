import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { Gray, glareAndDark, laplacianVariance, rgbToGray } from './mesure/vision';
import { Segmentation, alphaMask, keyFrame, segment, segmentWork } from './mesure/segmentation';
import { alignKey } from './mesure/align';
import { encryptJwt } from '../security/jwe';
import { randomQuadratic } from '../security/quadratic';
import { ScaleEnds, scaleFromEnds } from './mesure/scale-ends';
import { ReperageGeo, geoFeatures, poidsGeo, profilCle, reperageGeometrique, voteDentsHaut } from './mesure/geometrie-cle';
import { KeyEnds, autoKeyEnds } from './mesure/key-ends';
import { DenseProfile, DenseRequest, denseProfile } from './mesure/dense-profile';
import { Palette, colorPalette } from './mesure/palette';
import { removeBackgroundDetailed, rotateMask } from './detourage/background-removal';
import { learning } from './apprentissage/learning-store';
import { Descripteurs, cleDescriptor, perceptrons, photoDescriptor } from './apprentissage/perceptrons';
import { displayAlpha } from './detourage/display-mask';
import { BottomAlign, displayPlacement } from './mesure/bottom-align';
import { Horizontale, horizontale } from './mesure/horizontale';
import { refineTip } from './mesure/pointe';
import { AxeX, axeX } from './mesure/axe-x';
import { Echelle, bladeWidthPx, echelle } from './mesure/echelle';
import { echellePage } from './mesure/echelle-page';
import { mesurerGabarit, placerGabarit, type Gabarit } from './mesure/gabarit';
import { reponsesFictives, scanFictif } from './mesure/scan-fictif';
import { gabarits } from './references/gabarit-store';
import { lameDescriptor } from './mesure/creux-check';
import { typeRule, typeSignature } from './mesure/type-cle';
import { PROFONDEUR_OUTILS, ProfondeurContexte, creuxMesures, gradientAt, grayStats, imageStats, photoMesures } from './mesure/sous-outils';
import { BlankSignature, blankSignature } from './references/blank-signature';
import { CodeEbauche, codeEbauche } from './references/code-ebauche';
import { references } from './references/reference-store';
import { refKey } from './references/reference-model';
import { GlobalStats } from './analysis.logic';
import { ImageInfo, Point } from './analysis.types';
import { refineEdgesFullRes } from './detourage/edge-fullres';
import { MoteurAgrandissement, cadreCle, cadrerEtAgrandir } from './detourage/agrandissement';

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

/** Lot 12 : type de clé rendu avec le profil dense. */
export interface TypeCle {
  kind: 'taillee' | 'ebauche';
  creux: number;
  proba: number;
  source: 'regle' | 'perceptron';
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
  palette?: Palette;
  /**
   * Jeton JWT chiffré (JWE) propre à la photo : coefficients a, b, c d'une équation du second degré tirée
   * au hasard ; ses racines réelles sont les facteurs des échelles X et Y. Les coefficients ne sortent jamais en clair.
   */
  factorsToken: string;
  /** Encodages déjà faits pour la version courante (affichage JPEG, détourage PNG) : renvoyés sans réencoder. */
  encoded?: { version: number; jpeg?: Buffer; cutout?: Buffer; mask?: Buffer };
  /** Masque de travail de la gomme (version courante) et durées du détourage (ms). */
  work?: { mask: Uint8Array; width: number; height: number; scale: number };
  detourageMs?: Record<string, number>;
  /** Méthode de repérage retenue et sa plausibilité (confiance du détourage, 0..1). */
  detourage?: { methode: string; confiance: number; candidats: Array<{ methode: string; plausibilite: number }> };
  /** Cran de butée et pointe affinés (repère aligné sur le dos de la lame) de la version courante. */
  /** Clé retournée par l'utilisateur (« dents de l'autre côté ») : Y du repère de la clé inversé. */
  inverserDents?: boolean;
  /** Repérage géométrique des éléments (tête, butée, lame, dents, pointe), par version. */
  geo?: { version: number; geo: ReperageGeo | null };
  ends?: { version: number; res: KeyEnds | null; al?: BottomAlign | null; axe?: AxeX | null; orient?: { angle: number; miroir: boolean; retournee: boolean; correctionRad: number } };
  /** Mesures rapides de l'image (sous-outils de la profondeur) de la version courante. */
  po?: { version: number; image: ReturnType<typeof imageStats>; gris: ReturnType<typeof grayStats> };
  /** Signature de forme (référence) et échelle de la version courante. */
  sig?: { version: number; s: BlankSignature | null };
  /** Code ébauche (empreinte de la silhouette) de la version courante. */
  code?: { version: number; c: CodeEbauche | null };
  echelle?: { version: number; e: (Echelle & { score: number }) | null };
  /** Page du catalogue (PDF rendu en image, ou page A4 entière) : mm par pixel de la photo, références en taille réelle. */
  page?: { mmPerPx: number; source: 'pdf' | 'a4' };
  /** Lot 9 : profils denses déjà calculés pour la version courante (clé = requête arrondie), 8 au plus. */
  denseCache?: { version: number; map: Map<string, DenseProfile & { perceptrons?: { creuxFiabilite: number | null }; type?: TypeCle }> };
  /** Descripteurs des perceptrons (photo, clé) de la version courante. */
  descr?: { version: number; d: Descripteurs; withKey: boolean };
}

/** Stockage en mémoire des photos décodées (RGB brut), limité aux plus récentes. */
/** Lot de scans fictifs (gabarits du catalogue) : progression et résultats. */
export interface LotFictif {
  enCours: boolean;
  total: number;
  faits: number;
  erreurs: number;
  debut: string;
  fin?: string;
  /** Scans où les outils ont trouvé juste (butée, pointe à 0,3 mm près ; nombre de creux). */
  buteeOk: number;
  pointeOk: number;
  creuxOk: number;
  reentrainement?: unknown;
  derniere?: string;
}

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

  async add(buffer: Buffer, pageMm?: { largeur: number; hauteur: number } | null): Promise<ImageInfo> {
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
    // Rapport des scans : « certaines photos ont déjà un fond détouré » → canal alpha gardé comme masque de la clé.
    const provided = await this.providedAlpha(buffer, decoded.info.width, decoded.info.height).catch(() => null);
    const image: StoredImage = {
      id: randomUUID(),
      rgb: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.length),
      width: decoded.info.width,
      height: decoded.info.height,
      version: 1,
      touched: Date.now(),
      factorsToken: '',
    };
    image.page = echellePage(image.width, image.height, pageMm) ?? undefined;
    // Nouvelle photo : nouvelle équation, chiffrée dans un jeton JWE (24 h).
    image.factorsToken = encryptJwt({ img: image.id, ...randomQuadratic(), iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 86400 });
    this.images.set(image.id, image);
    // Scan enregistré dans cleservia (photo complète) : le navigateur n'en garde aucune copie.
    void this.persistScan(image);
    // Arrière-plan retiré par la gomme locale, après la réponse : la réponse part tout de suite (photo affichée),
    // les routes qui ont besoin du détourage attendent ready().
    if (provided) this.useProvidedAlpha(image, provided);
    else this.startBackground(image);
    this.evict();
    return this.info(image);
  }

  /**
   * Fond déjà détouré : canal alpha de la photo (PNG / WebP transparents), aux dimensions décodées. Gardé seulement s'il
   * détoure vraiment (3 % à 97 % de pixels transparents) ; null sinon (la gomme locale fait le détourage).
   */
  private async providedAlpha(buffer: Buffer, width: number, height: number): Promise<Uint8Array | null> {
    const meta = await sharp(buffer).metadata();
    if (!meta.hasAlpha) return null;
    const a = await sharp(buffer, { limitInputPixels: 120_000_000 })
      .rotate()
      .resize(this.maxEdge, this.maxEdge, { fit: 'inside', withoutEnlargement: true })
      .extractChannel('alpha')
      .raw()
      .toBuffer();
    if (a.length !== width * height) return null;
    let clear = 0;
    for (let i = 0; i < a.length; i += 7) if (a[i] < 128) clear++;
    const part = clear / Math.ceil(a.length / 7);
    if (part < 0.03 || part > 0.97) return null;
    const mask = new Uint8Array(a.length);
    for (let i = 0; i < a.length; i++) mask[i] = a[i] >= 128 ? 255 : 0;
    return mask;
  }

  /** Masque fourni par la photo : détourage immédiat (sans gomme), enregistré dans cleservia comme « fond fourni ». */
  private useProvidedAlpha(image: StoredImage, alpha: Uint8Array) {
    image.alpha = alpha;
    image.work = undefined;
    image.detourage = undefined;
    image.detourageMs = { gomme: 0, bord: 0, ombre: 0, masque: 0, total: 0, fondFourni: 1 };
    void learning.annotate(image.id, { reperage: { fondFourni: true } });
  }

  /** Lance la gomme de fond locale sur la version courante de la photo. */
  private startBackground(image: StoredImage, record = true) {
    const { rgb, width, height } = image;
    image.bgError = undefined;
    image.pending = learning
      .load()
      // Seuil des contours et outil ombre / clé affinés par leurs perceptrons (descripteur de la photo).
      .then(() => removeBackgroundDetailed(rgb, width, height, learning.reperageOptions(this.photoDescr(image))))
      .then(async ({ alpha, shadow, thumbnail, work, ms, reperage }) => {
        if (image.rgb === rgb) {
          image.alpha = alpha;
          image.work = work;
          image.detourageMs = ms;
          image.detourage = reperage;
          // Préparation des étapes suivantes (segmentation, masque d'affichage, descripteurs, butée / pointe) avant
          // la fin de « pending » : les requêtes qui attendent le détourage répondent ensuite sans recalcul.
          const tp = performance.now();
          try {
            this.segmentation(image.id);
            // Outils lancés en même temps : le masque d'affichage et la photo agrandie sont encodés par sharp sur ses
            // propres fils (libuv) pendant que le processeur prépare le placement (descripteurs, cran / pointe,
            // gabarit, axe X), puis la référence est cherchée dans cleservia (base) sans bloquer le reste.
            const masque = this.mask(image.id);
            const photo = image.version > 1 ? this.encode(image.id, 'jpeg').catch(() => null) : null;
            this.descriptors(image.id);
            this.axeOf(image.id);
            const echelle = this.echelleOf(image.id).catch(() => null);
            await Promise.all([masque, photo, echelle]);
          } catch {
            /* la requête suivante renverra l'erreur */
          }
          ms.preparation = Math.round(performance.now() - tp);
        }
        // Scan rechargé depuis cleservia : déjà enregistré et appris, on ne refait que le détourage.
        if (!record) return;
        // La photo complète est déjà enregistrée (persistScan, WebP) : plus de seconde copie réduite par scan. L'aperçu
        // compressé n'est créé que lorsque le scan sort des plus récents (entretien du stockage de cleservia).
        // Paramètres et rendu de la photo dans cleservia.
        void learning.record({
          id: image.id,
          createdAt: new Date().toISOString(),
          width,
          height,
          params: { version: image.version, reperage: learning.reperageOptions(this.photoDescr(image)) },
          // Rendu + mesures du repérage pour l'affinage (durée, surface de la clé, objets retirés, ombre séparée).
          rendu: { removedPx: shadow.removedPx, reperage: { ...this.detourageStats(image, ms), ...reperage } },
          thumbnail,
        });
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

  /** Scan enregistré dans cleservia : photo complète de la version courante (JPEG), dimensions et version. */
  private async persistScan(image: StoredImage) {
    const version = image.version;
    // WebP (qualité 84) : environ deux fois plus léger que le JPEG 4:4:4 servi au navigateur, relu tel quel par sharp.
    const webp = await sharp(Buffer.from(image.rgb.buffer, image.rgb.byteOffset, image.rgb.length), { raw: { width: image.width, height: image.height, channels: 3 } })
      .webp({ quality: 84, effort: 2 })
      .toBuffer()
      .catch(() => null);
    if (!webp || image.version !== version) return;
    await learning.saveScan(image.id, webp, image.width, image.height, { version });
  }

  private readonly restoring = new Map<string, Promise<void>>();
  /**
   * Scan absent de la mémoire (redémarrage, mise en veille, photo évincée) : relu depuis cleservia, même identifiant
   * et même version ; détourage refait. Sans effet si la photo est déjà en mémoire ou inconnue de la base.
   */
  restore(id: string): Promise<void> {
    if (this.images.has(id)) return Promise.resolve();
    let p = this.restoring.get(id);
    if (!p) {
      p = (async () => {
        const scan = await learning.scanImage(id).catch(() => null);
        if (!scan || this.images.has(id)) return;
        const decoded = await this.decode(scan.jpeg);
        const image: StoredImage = {
          id,
          rgb: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.length),
          width: decoded.info.width,
          height: decoded.info.height,
          version: scan.version,
          touched: Date.now(),
          factorsToken: '',
        };
        image.factorsToken = encryptJwt({ img: id, ...randomQuadratic(), iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 86400 });
        this.images.set(id, image);
        this.startBackground(image, false);
        this.evict();
        console.log(`[images] scan ${id} relu depuis cleservia.`);
      })()
        .catch((e: Error) => console.warn(`[images] scan ${id} non relu : ${e.message}`))
        .finally(() => this.restoring.delete(id));
      this.restoring.set(id, p);
    }
    return p;
  }

  get(id: string): StoredImage {
    const image = this.images.get(id);
    if (!image) throw new NotFoundException('Scan introuvable dans la base : rouvrez la photo.');
    image.touched = Date.now();
    return image;
  }

  info(image: StoredImage): ImageInfo {
    return {
      id: image.id,
      width: image.width,
      height: image.height,
      version: image.version,
      background: image.alpha ? 'removed-ai' : image.pending ? 'pending' : 'error',
      // Durées du détourage (ms) : gomme, bord, ombre, masque, préparation des étapes suivantes.
      detourageMs: image.detourageMs ?? null,
      detourage: image.detourage ?? null,
      backgroundError: image.bgError,
      factorsToken: image.factorsToken,
      page: image.page ?? null,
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
      const a = Buffer.from(displayAlpha(seg, keyFrame(seg)?.componentId ?? null));
      // Compression rapide (niveau 1) : le masque reste petit (fond uni) et part sans attendre.
      const png = await sharp(Buffer.alloc(a.length, 255), { raw: { width: seg.width, height: seg.height, channels: 1 } })
        .joinChannel(a, { raw: { width: seg.width, height: seg.height, channels: 1 } })
        .png({ compressionLevel: 1, adaptiveFiltering: false, palette: false })
        .toBuffer();
      if (image.version === version) this.encodedOf(image).mask = png;
      return { png, width: seg.width, height: seg.height };
    }
    return { png: enc.mask, width: seg.width, height: seg.height };
  }

  /** Mesures du détourage enregistrées dans cleservia : durées, surface de la clé, objets retirés autour d'elle. */
  private detourageStats(image: StoredImage, ms: Record<string, number>) {
    try {
      const seg = this.segmentation(image.id);
      const f = keyFrame(seg);
      const key = seg.components.find((c) => c.id === f?.componentId);
      const total = seg.width * seg.height || 1;
      return {
        ms,
        surfaceClePct: key ? Math.round((key.area / total) * 10000) / 100 : null,
        objetsRetires: Math.max(0, seg.components.length - 1),
        ombre: seg.shadow ? { presente: seg.shadow.present, retiree: seg.shadow.removed } : null,
      };
    } catch {
      return { ms };
    }
  }

  /** Détourage de la clé (calculé une fois par photo). */
  segmentation(id: string): Segmentation {
    const image = this.get(id);
    const alpha = image.alpha;
    if (!alpha) {
      throw new UnprocessableEntityException(
        image.pending
          ? 'Détourage en cours : réessayez dans un instant.'
          : `Détourage impossible : ${image.bgError ?? 'aucun masque'}`,
      );
    }
    // Masque de travail de la gomme : segmentation directe (pas d'agrandissement puis réduction du masque).
    image.seg ??= image.work ? segmentWork(image.work.mask, image.work.width, image.work.height, image.work.scale) : segment(alpha, image.width, image.height);
    image.seg.inverserDents = !!image.inverserDents;
    return image.seg;
  }

  /** Palette couleur clé / ombre / fond et booléen « ombre présente » (calculée une fois par photo). */
  palette(id: string): Palette {
    const image = this.get(id);
    image.palette ??= colorPalette(image.rgb, image.width, image.height, this.segmentation(id));
    return image.palette;
  }

  /** Descripteur photo des perceptrons (netteté, reflets, zones sombres, format), sans le détourage. */
  private photoDescr(image: StoredImage): number[] {
    if (image.descr?.version === image.version) return image.descr.d.photo;
    let photo: number[];
    try {
      photo = photoDescriptor(this.stats(image.id), image.width, image.height);
    } catch {
      photo = photoDescriptor({ sharp: 0, glare: 0, dark: 0 }, image.width, image.height);
    }
    image.descr = { version: image.version, d: { photo }, withKey: false };
    perceptrons.remember(image.id, { photo });
    return photo;
  }

  /**
   * Descripteurs des perceptrons : photo + clé (longueur, largeur, surface, ombre, confiance de l'épaulement),
   * calculés une fois par version de la photo et enregistrés dans cleservia (apprentissage des questionnaires).
   */
  descriptors(id: string): Descripteurs {
    const image = this.get(id);
    const photo = this.photoDescr(image);
    if (image.descr?.withKey) return image.descr.d;
    let cle: number[] | undefined;
    try {
      const seg = this.segmentation(id);
      const f = keyFrame(seg);
      if (f) {
        const comp = seg.components.find((c) => c.id === f.componentId);
        const confidence = this.endsOf(image)?.confidence ?? 0;
        cle = cleDescriptor(photo, {
          lengthPx: f.lengthPx,
          widthPx: f.yMax - f.yMin,
          areaPx: (comp?.area ?? 0) / (seg.scale * seg.scale || 1),
          imgW: image.width,
          imgH: image.height,
          shadow: !!seg.shadow?.present,
          confidence,
        });
      }
    } catch {
      return { photo };
    }
    const d: Descripteurs = { ...(image.descr?.d ?? { photo }), photo, ...(cle ? { cle } : {}) };
    image.descr = { version: image.version, d, withKey: !!cle };
    if (cle) perceptrons.remember(id, { photo, cle });
    return d;
  }

  /** Perceptron « horizontale/dos-fiable » : null tant qu'il n'a rien appris. */
  private dosFiable = (x: number[]) => (perceptrons.updates('horizontale', 'dos-fiable') ? perceptrons.predict('horizontale', 'dos-fiable', x) : null);

  /**
   * Outil 3 — orientation d'affichage : dos de la lame (droite ajustée sur le bas de la clé, entre le cran de butée et
   * la pointe) horizontal, pointe à DROITE, dents en HAUT. Perceptrons appliqués : « orientation/miroir » (pointe du
   * mauvais côté), « orientation/retournee » (dents du mauvais côté), « alignement/correction » (rotation fine).
   * Résultat enregistré dans cleservia (rendu.orientation).
   */
  orientation(id: string, ends: KeyEnds | null) {
    const image0 = this.get(id);
    const seg = this.segmentation(id);
    const f = keyFrame(seg);
    if (!f) return null;
    const cle = this.descriptors(id).cle;
    // Portion de la lame : du cran de butée (+ 8 %) à la pointe (− 6 %), sinon 40 % → 90 % de la longueur.
    let from: number | undefined, to: number | undefined;
    let tipSign = 1;
    if (ends) {
      const xOf = (p: Point) => (p[0] - f.origin[0]) * f.u[0] + (p[1] - f.origin[1]) * f.u[1];
      const xb = xOf(ends.butee), xt = xOf(ends.tip);
      if (xt < xb) tipSign = -1;
      const lo = Math.min(xb, xt), hi = Math.max(xb, xt), L = hi - lo;
      if (L > 30) {
        from = lo + 0.08 * L;
        to = hi - 0.06 * L;
      }
    }
    // Outil « horizontale » : droite du dos si le bas est un dos droit, sinon (double profil) droites symétriques.
    const al: Horizontale | null = horizontale(seg, f, from, to, this.dosFiable);
    if (al) perceptrons.remember(id, { horiz10: al.sousOutils, horizSource: al.source });
    let u: Point = al?.u ?? f.u, n: Point = al?.n ?? f.n;
    // La pointe (moteur key-ends) décide du sens de X.
    if (tipSign < 0) u = [-u[0], -u[1]];
    const p = (outil: string, nom: string) => (cle && perceptrons.updates(outil, nom) ? perceptrons.predict(outil, nom, cle) : null);
    const pm = p('orientation', 'miroir'), pr = p('orientation', 'retournee'), pc = p('alignement', 'correction');
    // Côté des dents par la géométrie (rugosité des deux bords de la lame) : décide quand il est net, y compris sur une
    // photo agrandie (upscale) ; le perceptron « orientation/retournee » ne tranche que si les deux bords se ressemblent.
    const pcl = profilCle(seg, { ...f, u, n });
    // Méthode « dents vers le haut » : cinq indices (rugosité, creux, rectitude, épaulement, biseau) votent.
    const vd = pcl ? voteDentsHaut(pcl) : null;
    const cote = vd?.cote ?? 0;
    if (cote < 0) n = [-n[0], -n[1]];
    const miroir = (pm ?? 0) > 0.5, retournee = cote === 0 && (pr ?? 0) > 0.5;
    if (miroir) u = [-u[0], -u[1]];
    if (retournee) n = [-n[0], -n[1]];
    const base = displayPlacement(u, n);
    const angle = base.angle + (pc ?? 0);
    const res = {
      angle,
      flip: base.flip,
      miroir,
      retournee,
      correctionRad: pc ?? 0,
      alignement: al ? { correctionDeg: al.correctionDeg, residuPx: al.residuPx, points: al.points, source: al.source, dosFiable: al.dosFiable, confiance: al.confiance, sousOutils: al.sousOutils } : null,
    };
    if (image0.ends) image0.ends.orient = { angle, miroir, retournee, correctionRad: res.correctionRad };
    void learning.annotate(id, {
      orientation: { angleDeg: Math.round((angle * 180) / Math.PI * 100) / 100, flip: base.flip, miroir, retournee, dentsEnHaut: vd ? { score: vd.score, votes: vd.votes } : null, correctionRad: res.correctionRad, alignement: res.alignement },
    });
    return res;
  }

  /**
   * Décalage de l'axe X (px, le long de Y) appris par le perceptron « axe/decalage » : fraction de la largeur de la clé.
   * 0 tant qu'il n'a rien appris.
   */
  axisOffset(id: string): number {
    const axe = this.axeOf(id);
    return axe ? axe.apprisPx : 0;
  }

  /** Signature de forme de la clé (reconnaissance de la référence), une fois par version. */
  signatureOf(id: string): BlankSignature | null {
    const image = this.get(id);
    if (image.sig?.version !== image.version) {
      let s: BlankSignature | null = null;
      try {
        s = blankSignature(this.segmentation(id), this.gray(id));
      } catch {
        s = null;
      }
      image.sig = { version: image.version, s };
    }
    return image.sig.s;
  }

  /** Code ébauche de la clé (empreinte de la silhouette, stable quand le point de vue change), une fois par version. */
  codeOf(id: string): CodeEbauche | null {
    const image = this.get(id);
    if (image.code?.version !== image.version) {
      let c: CodeEbauche | null = null;
      try {
        c = codeEbauche(this.segmentation(id));
      } catch {
        c = null;
      }
      image.code = { version: image.version, c };
    }
    return image.code.c;
  }

  /**
   * Références de cleservia les plus ressemblantes par la forme seule (code ébauche, signature, proportions de la lame,
   * cran de butée, bout), avec l'axe X et la largeur de lame qui ont servi. null si la clé n'est pas placée.
   */
  async referenceParForme(id: string) {
    const image = this.get(id);
    const axe = this.axeOf(id);
    const f = keyFrame(this.segmentation(id));
    if (!axe || !f) return null;
    const W = bladeWidthPx(this.segmentation(id), f.componentId, axe.origin, axe.u, axe.n, axe.lengthPx);
    const e = image.ends?.res;
    const m = await references.match({
      signature: this.signatureOf(id),
      ratio: Number.isFinite(W) && axe.lengthPx > 0 ? W / axe.lengthPx : null,
      profil: null,
      cleType: null,
      longueurMm: null,
      largeurMm: null,
      creux: null,
      cran: e?.cran?.features ?? null,
      bout: e?.bout ?? null,
      code: this.codeOf(id)?.v ?? null,
    });
    return { ...m, axe, W };
  }

  /**
   * Lot 8 — échelle en mm calculée avec le placement : référence reconnue (signature, proportions, cran, bout), puis
   * deux cotes (butée → pointe sur l'axe X, plat → dent perpendiculairement à la lame) ; écart X / Y signalé ;
   * facteur appris de la référence × perceptron « echelle/correction ». null si aucune référence n'est reconnue.
   */
  async echelleOf(id: string): Promise<(Echelle & { score: number }) | null> {
    const image = this.get(id);
    if (image.echelle?.version === image.version) return image.echelle.e;
    const version = image.version;
    const c = await this.referenceParForme(id);
    let out: (Echelle & { score: number }) | null = null;
    if (image.page) {
      // Page du catalogue : références imprimées en taille réelle, échelle connue (même en X et en Y).
      const mm = image.page.mmPerPx;
      out = {
        reference: image.page.source === 'pdf' ? 'Page du catalogue (PDF, taille réelle)' : 'Page A4 210 × 297 mm (taille réelle)',
        mmPerPx: mm,
        mmPerPxY: mm,
        longueurPx: c ? Math.round(c.axe.lengthPx * 10) / 10 : 0,
        largeurPx: c && Number.isFinite(c.W) ? Math.round(c.W * 10) / 10 : 0,
        ecartPct: null,
        coherente: true,
        facteur: 1,
        score: 1,
      };
    } else if (c) {
      const { axe, W } = c;
      const r = c.recognized;
      if (r && (r.longueurMm || r.largeurMm)) {
        const cle = this.descriptors(id).cle;
        const corr = cle && perceptrons.updates('echelle', 'correction') ? perceptrons.predict('echelle', 'correction', cle) : 0;
        const ech = echelle({ libelle: r.libelle, longueurMm: r.longueurMm, largeurMm: r.largeurMm, facteur: await references.facteurEchelle(r.reference) }, axe.lengthPx, W, corr);
        if (ech) out = { ...ech, score: r.score };
      }
      if (out) void learning.annotate(id, { echelle: { ...out, cle: refKey(out.reference) } });
    }
    if (image.version === version) image.echelle = { version, e: out };
    return out;
  }

  /**
   * Outil 6 — axe X des mesures : direction = droite du dos de la lame, position = bas de la tête (+ décalage appris par
   * « axe/decalage » sur les caractéristiques « dos »), origine au cran de butée. Calculé une fois par version et rendu
   * avec le placement (pas d'appel séparé du navigateur).
   */
  axeOf(id: string): AxeX | null {
    const image = this.get(id);
    const res = this.endsOf(image);
    const cache = image.ends!;
    if (cache.axe !== undefined) return cache.axe;
    const seg = this.segmentation(id);
    const f = keyFrame(seg);
    let axe: AxeX | null = null;
    if (res && f) {
      const xOf = (p: Point) => (p[0] - f.origin[0]) * f.u[0] + (p[1] - f.origin[1]) * f.u[1];
      const xb = xOf(res.butee), xt = xOf(res.tip), L = Math.abs(xt - xb);
      const al = cache.al ?? (L > 30 ? horizontale(seg, f, Math.min(xb, xt) + 0.08 * L, Math.max(xb, xt) - 0.06 * L, this.dosFiable) : null);
      cache.al = al;
      if (al) {
        // Dos orienté vers la pointe trouvée.
        const tipward = (res.tip[0] - res.butee[0]) * al.u[0] + (res.tip[1] - res.butee[1]) * al.u[1] >= 0;
        const a2 = tipward ? al : { ...al, u: [-al.u[0], -al.u[1]] as Point };
        const learned = (x: number[]) => (perceptrons.updates('axe', 'decalage') ? perceptrons.predict('axe', 'decalage', x) : null);
        axe = axeX(seg, f.componentId, res.butee, res.tip, a2, learned);
      }
    }
    cache.axe = axe;
    if (axe) {
      perceptrons.remember(id, { dos: axe.features });
      void learning.annotate(id, { axe: { teteOffsetPx: axe.teteOffsetPx, dosOffsetPx: axe.dosOffsetPx, apprisPx: axe.apprisPx, longueurPx: Math.round(axe.lengthPx * 10) / 10 } });
    }
    return axe;
  }

  /** Profil dense : un repère par pas du cran de butée à la pointe, creux et statistiques. */
  dense(id: string, req: DenseRequest): DenseProfile & { perceptrons?: { creuxFiabilite: number | null }; type?: TypeCle } {
    const image = this.get(id);
    // Lot 9 : profil mis en cache par version (le même placement redemandé répond aussitôt).
    const r = (v: number) => Math.round(v * 100) / 100;
    const key = [req.origin[0], req.origin[1], req.u[0], req.u[1], req.n[0], req.n[1], req.lengthPx, req.stepPx ?? 1, req.mmPerPx ?? 0, req.mmPerPxY ?? 0]
      .map((v) => (typeof v === 'number' ? r(v * 100) : v))
      .join(',');
    if (image.denseCache?.version !== image.version) image.denseCache = { version: image.version, map: new Map() };
    const hit = image.denseCache.map.get(key);
    if (hit) return hit;
    const t0 = performance.now();
    // Descripteurs préparés (cran, bout, dos) : la forme de lame et le contrôle des creux en dépendent.
    this.descriptors(id);
    // Droite du dos (outil 6) : pied des repères ramené dessus quand l'axe demandé suit la lame.
    let dosT: number | null = null;
    const axe = image.ends?.axe;
    if (axe) {
      const lu = Math.hypot(req.u[0], req.u[1]) || 1, ln = Math.hypot(req.n[0], req.n[1]) || 1;
      if (Math.abs((req.u[0] * axe.u[0] + req.u[1] * axe.u[1]) / lu) > 0.999) {
        dosT = ((axe.dosPoint[0] - req.origin[0]) * req.n[0] + (axe.dosPoint[1] - req.origin[1]) * req.n[1]) / ln;
      }
    }
    // Gabarit du catalogue : haut de lame de l'ébauche (non taillée) et dos, dans le repère demandé (axe parallèle).
    let gabarit: { hautT: number; dosT: number } | null = null;
    const gp = image.ends?.res?.gabarit;
    if (gp) {
      const lu = Math.hypot(req.u[0], req.u[1]) || 1, ln = Math.hypot(req.n[0], req.n[1]) || 1;
      const du = Math.hypot(gp.dos[1][0] - gp.dos[0][0], gp.dos[1][1] - gp.dos[0][1]) || 1;
      if (Math.abs(((gp.dos[1][0] - gp.dos[0][0]) * req.u[0] + (gp.dos[1][1] - gp.dos[0][1]) * req.u[1]) / (lu * du)) > 0.998) {
        const t = (p: Point) => ((p[0] - req.origin[0]) * req.n[0] + (p[1] - req.origin[1]) * req.n[1]) / ln;
        gabarit = { hautT: (t(gp.haut[0]) + t(gp.haut[1])) / 2, dosT: (t(gp.dos[0]) + t(gp.dos[1])) / 2 };
        if (dosT === null) dosT = gabarit.dosT;
      }
    }
    // Lot 10 : forme de lame (bout, cran, dos) → sensibilité ; perceptron « creux/fiabilite » → contrôle de chaque creux.
    const e = image.ends?.res;
    const lame = lameDescriptor(e?.bout, e?.cran?.features, axe?.features);
    const creuxScorer = (x: number[]) => (perceptrons.updates('creux', 'fiabilite') ? perceptrons.predict('creux', 'fiabilite', x) : null);
    const positionShift = (x: number[]) => (perceptrons.updates('reperes', 'position') ? perceptrons.predict('reperes', 'position', x) : null);
    const doubleScorer = (x: number[]) => (perceptrons.updates('double', 'presence') >= 3 ? perceptrons.predict('double', 'presence', x) : null);
    const res = denseProfile(this.segmentation(id), this.gray(id), { ...req, dosT, hautGabaritT: gabarit?.hautT ?? null, creuxScorer, positionShift, doubleScorer, creuxSensitivity: learning.creuxSensitivity(lame) });
    if (!res) throw new UnprocessableEntityException('Profil dense impossible : clé ou axes X,Y introuvables.');
    const scores = res.creux.map((c) => c.score ?? 0);
    const fiab = scores.length && perceptrons.updates('creux', 'fiabilite') ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 1000) / 1000 : null;
    // Caractéristiques des creux gardées pour l'apprentissage (questionnaire : nombre réel de creux, repères).
    const liste = res.creux.filter((c) => c.features).map((c) => [...c.features!, c.score ?? 0]);
    const mean = liste.length ? liste[0].slice(0, -1).map((_, j) => Math.round((liste.reduce((a, v) => a + v[j], 0) / liste.length) * 1000) / 1000) : undefined;
    perceptrons.remember(id, { creuxListe: liste, ...(mean ? { creux: mean } : {}), ...(lame ? { lame } : {}) });
    // Lot 12 : type de clé rendu avec le profil (signature + perceptron « type/taillee » dès 5 apprentissages).
    const sig = typeSignature({ creux: res.creux, bladeH: res.bladeHPx ?? 0, removedPercent: res.stats.removedPercent, marches: e?.marches, cranScore: e?.cran?.score ?? null });
    const pt = perceptrons.updates('type', 'taillee') >= 5 ? perceptrons.predict('type', 'taillee', sig) : null;
    const regle = typeRule(sig);
    const proba = Math.round((pt ?? regle) * 1000) / 1000;
    const type: TypeCle = { kind: proba >= 0.5 ? 'taillee' : 'ebauche', creux: res.creux.length, proba, source: pt === null ? 'regle' : 'perceptron' };
    perceptrons.remember(id, { type: sig, ...(res.doubleFeatures ? { double: res.doubleFeatures } : {}) });
    // Sous-outils (10 par outil) → perceptrons « profondeur/<outil> » → profondeur réelle estimée de chaque creux.
    this.calibrerProfondeurs(id, res, { sig, proba, perceptron: pt !== null }, Math.round(performance.now() - t0));
    const out = { ...res, perceptrons: { creuxFiabilite: fiab }, type };
    image.denseCache.map.set(key, out);
    if (image.denseCache.map.size > 8) image.denseCache.map.delete(image.denseCache.map.keys().next().value as string);
    const ms = Math.round(performance.now() - t0);
    void learning.annotate(id, {
      // Dix sous-outils des deux bords et outil « dents » : lignes retenues et hauteur de chaque dent.
      bords: res.niveaux ? { haut: res.niveaux.haut, bas: res.niveaux.bas, source: res.niveaux.source, confiance: res.niveaux.confiance, sousOutils: res.niveaux.sousOutils } : null,
      dents: (res.dents ?? []).map((d) => ({ bord: d.bord, n: d.index, xPx: d.xPx, hauteurPx: d.hauteurPx })),
      profil: {
        ms, lignes: res.lines.length, creux: res.creux.length, ecartes: res.ecartes?.length ?? 0, dosUtilise: dosT !== null,
        // Nombre de profils et décision de l'outil « double profil » (rapport des scans).
        nbProfils: res.nbProfils ?? 1, doubleProba: res.doubleProba ?? null, doubleSource: res.doubleSource ?? null,
        creuxBas: res.creux.filter((c) => c.profil === 'bas').length,
      },
    });
    return out;
  }

  /**
   * Profondeur réelle des creux (fond → bas de la clé) : 130 sous-outils (10 par outil) mesurent ce qui peut fausser la
   * profondeur ; chaque outil a un perceptron « profondeur/<outil> » qui en tire un terme de correction (log). Profondeur
   * réelle = hauteur au-dessus du dos (mm) × exp(Σ des termes), bornée à ± 40 %. Termes nuls tant que rien n'est appris.
   */
  private calibrerProfondeurs(id: string, res: DenseProfile, type: { sig: number[]; proba: number; perceptron: boolean }, ms: number) {
    const image = this.get(id);
    try {
      const seg = this.segmentation(id), gray = this.gray(id), f = keyFrame(seg);
      if (image.po?.version !== image.version) image.po = { version: image.version, image: imageStats(image.rgb, image.width, image.height), gris: grayStats(gray) };
      const cache = image.ends, e = cache?.res ?? null, axe = cache?.axe ?? null, al = cache?.al ?? null, ech = image.echelle?.e ?? null;
      const key = f ? seg.components.find((c) => c.id === f.componentId) : undefined;
      const sc2 = seg.scale * seg.scale || 1;
      const keyArea = (key?.area ?? 0) / sc2;
      const W = f ? f.yMax - f.yMin : 0;
      const nLines = res.lines.length;
      const sampleTops = res.lines.filter((_, i) => i % Math.max(1, Math.floor(nLines / 100)) === 0);
      const n: Point = axe ? axe.n : [0, -1];
      const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
      const bord = mean(sampleTops.map((l) => gradientAt(gray, l.top, n)));
      const fondG = res.creux.map((c) => gradientAt(gray, c.bottom, n));
      const ctx: ProfondeurContexte = {
        width: image.width,
        height: image.height,
        version: image.version,
        image: image.po.image,
        gris: image.po.gris,
        stats: this.stats(id),
        detourage: {
          surfaceCle: keyArea / (image.width * image.height || 1),
          composantes: seg.components.length,
          ombre: !!seg.shadow?.present,
          ombreSurface: keyArea ? (seg.shadow?.areaPx ?? 0) / keyArea : 0,
          compacite: f && W ? keyArea / (f.lengthPx * W) : 0,
          contrasteBord: bord,
          objetsRetires: Math.max(0, seg.components.length - 1),
          msGomme: image.detourageMs?.gomme ?? 0,
          msOmbre: image.detourageMs?.ombre ?? 0,
          cadre: f ? f.lengthPx / Math.hypot(image.width, image.height) : 0,
        },
        orientation: al
          ? { correctionDeg: al.correctionDeg, residuPx: al.residuPx, partGardee: al.attendus ? al.points / al.attendus : 0, miroir: !!cache?.orient?.miroir, retournee: !!cache?.orient?.retournee, angle: cache?.orient?.angle ?? 0, correctionRad: cache?.orient?.correctionRad ?? 0, portion: f ? (al.attendus / seg.scale) / f.lengthPx : 0 }
          : null,
        butee: e ? { score: e.cran?.score ?? 0, confiance: e.confidence, epaulement: e.shoulderFound, marche: e.cran?.features ?? null, crans: (e.marches ?? []).filter((m) => m.kind === 'cran').length, dents: (e.marches ?? []).filter((m) => m.kind === 'dent').length } : null,
        pointe: e ? { bout: e.bout ?? null, longueurDiag: Math.hypot(e.tip[0] - e.butee[0], e.tip[1] - e.butee[1]) / Math.hypot(image.width, image.height), deplacementPx: Math.abs((e.bout?.[5] ?? 0) * Math.hypot(e.tip[0] - e.butee[0], e.tip[1] - e.butee[1])) } : null,
        axe: axe ? { dos: axe.features, tete: axe.teteOffsetPx, dosOffset: axe.dosOffsetPx, appris: axe.apprisPx, W, yMax: axe.yMax, L: axe.lengthPx } : null,
        reference: ech
          ? { reconnue: true, score: ech.score, aLongueur: ech.longueurPx > 0, aLargeur: ech.ecartPct !== null, signature: !!image.sig?.s, ratio: axe && axe.lengthPx ? W / axe.lengthPx : 0, cran: !!e?.cran, bout: !!e?.bout, facteur: ech.facteur }
          : { reconnue: false, score: 0, aLongueur: false, aLargeur: false, signature: !!image.sig?.s, ratio: axe && axe.lengthPx ? W / axe.lengthPx : 0, cran: !!e?.cran, bout: !!e?.bout, facteur: 1 },
        echelle: ech ? { mmPerPx: ech.mmPerPx, mmPerPxY: ech.mmPerPxY, ecartPct: ech.ecartPct, coherente: ech.coherente, facteur: ech.facteur, longueurPx: ech.longueurPx, largeurPx: ech.largeurPx } : null,
        profil: { lignes: nLines, L: axe?.lengthPx ?? res.lines[nLines - 1]?.x ?? 0, nominal: res.stats.unit === 'mm' && ech ? res.stats.nominal / ech.mmPerPxY : res.stats.nominal, meanHeight: res.stats.unit === 'mm' && ech ? res.stats.meanHeight / ech.mmPerPxY : res.stats.meanHeight, removedPercent: res.stats.removedPercent, dosUtilise: !!axe, step: res.stepPx, ms, ecartes: res.ecartes?.length ?? 0, bladeH: res.bladeHPx ?? 0 },
        type: { signature: type.sig, proba: type.proba, perceptron: type.perceptron },
        qualite: { bord, fond: mean(fondG) },
      };
      const photo = photoMesures(ctx);
      const nominalPx = ctx.profil.nominal;
      const parCreux = creuxMesures(
        res.creux.map((c, i) => ({
          features: c.features ?? [],
          score: c.score ?? 0,
          xb: c.xBottomPx,
          depthPx: c.depthPx,
          widthPx: c.widthPx,
          hauteurDosPx: c.hauteurDosPx ?? 0,
          footT: c.calib?.footT ?? 0,
          shift: c.calib?.shift ?? 0,
          slopeL: c.calib?.slopeL ?? 0,
          slopeR: c.calib?.slopeR ?? 0,
          fondNettete: fondG[i] ?? 0,
        })),
        nominalPx,
        res.bladeHPx ?? nominalPx,
        ctx.profil.L,
      );
      const pred = (o: string, x: number[]) => (perceptrons.updates('profondeur', o) ? perceptrons.predict('profondeur', o, x) : 0);
      const base = PROFONDEUR_OUTILS.filter((o) => o !== 'creux' && o !== 'reperes').reduce((s, o) => s + pred(o, photo[o as keyof typeof photo]), 0);
      res.creux.forEach((c, i) => {
        const corr = Math.max(-0.4, Math.min(0.4, base + pred('creux', parCreux[i].creux) + pred('reperes', parCreux[i].reperes)));
        c.correctionPct = Math.round((Math.exp(corr) - 1) * 1000) / 10;
        c.profondeurReelleMm = c.hauteurDosMm != null ? Math.round(c.hauteurDosMm * Math.exp(corr) * 1000) / 1000 : null;
      });
      perceptrons.remember(id, { po: { photo, creux: parCreux.map((m, i) => ({ ...m, mesureMm: res.creux[i].hauteurDosMm ?? null })) } });
    } catch (err) {
      console.warn(`[profondeur] calibrage impossible : ${(err as Error).message}`);
    }
  }

  /**
   * Lot 9 : profil dense préparé juste après le placement (axe X du serveur, échelle en mm si connue), dans le cache :
   * la requête du navigateur qui suit répond sans calcul.
   */
  warmDense(id: string, mm: { mmPerPx: number; mmPerPxY: number } | null): void {
    setImmediate(() => {
      try {
        const axe = this.axeOf(id);
        if (!axe) return;
        this.dense(id, { origin: axe.origin, u: axe.u, n: axe.n, lengthPx: axe.lengthPx, mmPerPx: mm?.mmPerPx ?? null, mmPerPxY: mm ? mm.mmPerPxY : null });
      } catch {
        /* la requête du navigateur renverra l'erreur */
      }
    });
  }

  /**
   * Cran de butée et pointe placés automatiquement, puis axes X,Y (comme deux appuis manuels). Perceptrons : décalage
   * de la butée (questionnaires + « butee/decalage »), décalage de la pointe (« pointe/decalage »), confiance pondérée
   * par « butee/fiabilite », fiabilité de la pointe (« pointe/fiabilite »).
   */
  /**
   * Outil 4 — cran de butée et pointe, avec le modèle et l'orientation :
   * 1) premier placement (outil « à cran » + perceptron « cran/est-cran ») sur le repère de la clé ;
   * 2) droite du dos de la lame entre ce cran et la pointe (outil 3) ;
   * 3) cran recherché à nouveau dans le repère aligné sur cette droite (profil du haut mesuré perpendiculairement
   *    à la vraie lame : marches plus nettes, cran mieux placé), qui sert ensuite à l'orientation.
   * Calculé une fois par version de la photo ; caractéristiques de la marche retenue mémorisées pour l'apprentissage.
   */
  private endsOf(image: StoredImage): KeyEnds | null {
    if (image.ends?.version === image.version) return image.ends.res;
    const seg = this.segmentation(image.id);
    const f = keyFrame(seg);
    const scorer = (x: number[]) => (perceptrons.updates('cran', 'est-cran') ? perceptrons.predict('cran', 'est-cran', x) : null);
    const scorerSousOutils = (x: number[]) => (perceptrons.updates('cran', 'sous-outils') ? perceptrons.predict('cran', 'sous-outils', x) : null);
    let res = f ? autoKeyEnds(seg, { frame: f, scorer, scorerSousOutils }) : null;
    let affine = false;
    if (f && res) {
      const xOf = (p: Point) => (p[0] - f.origin[0]) * f.u[0] + (p[1] - f.origin[1]) * f.u[1];
      const xb = xOf(res.butee), xt = xOf(res.tip), L = Math.abs(xt - xb);
      const al = L > 30 ? horizontale(seg, f, Math.min(xb, xt) + 0.08 * L, Math.max(xb, xt) - 0.06 * L, this.dosFiable) : null;
      if (al) {
        const again = autoKeyEnds(seg, { frame: { ...f, u: al.u, n: al.n }, scorer, scorerSousOutils });
        if (again) {
          res = again;
          affine = true;
        }
      }
    }
    // Outil 5 : bout de la clé affiné en pleine résolution le long de la lame (le détourage est à la taille de travail).
    let raffinePx = 0, nettete = 0;
    if (res) {
      const dx = res.tip[0] - res.butee[0], dy = res.tip[1] - res.butee[1], L = Math.hypot(dx, dy);
      if (L > 30) {
        const u: Point = [dx / L, dy / L];
        const px = 1 / seg.scale;
        const r = refineTip(this.gray(image.id), res.tip, u, 3 * px, 4 * px);
        nettete = r.gradient;
        const moved = (r.point[0] - res.tip[0]) * u[0] + (r.point[1] - res.tip[1]) * u[1];
        // Bord net seulement (≥ 12 niveaux de gris) : sinon l'extrémité du détourage est gardée.
        if (r.gradient >= 12 && Math.abs(moved) > 0.05) {
          const ends = scaleFromEnds(seg, res.butee, r.point, null, 'butee');
          if (ends) {
            res = { ...res, tip: r.point, ends };
            raffinePx = moved;
          }
        }
        const bout = [...(res.bout ?? [0, 0, 0, 0]), Math.round((nettete / 255) * 1000) / 1000, Math.round((raffinePx / L) * 10000) / 10000];
        res = { ...res, bout };
      }
    }
    // Repérage géométrique (formes-cle.json) mêlé au tracé : butée et pointe fondues avec un poids appris dans cleservia.
    if (res && f) {
      const dx = res.tip[0] - res.butee[0], dy = res.tip[1] - res.butee[1], L = Math.hypot(dx, dy);
      // Repère de la géométrie : X le long de butée → pointe (lame), Y du même côté que le repère de la clé.
      const uu: Point = L > 0 ? [dx / L, dy / L] : f.u;
      let nn: Point = [-uu[1], uu[0]];
      if (nn[0] * f.n[0] + nn[1] * f.n[1] < 0) nn = [-nn[0], -nn[1]];
      const pc = L > 30 ? profilCle(seg, { ...f, u: uu, n: nn }) : null;
      const geo = pc ? reperageGeometrique(pc) : null;
      image.geo = { version: image.version, geo };
      if (geo) {
        const u: Point = [dx / L, dy / L];
        const xOf = (p: Point) => (p[0] - res!.butee[0]) * u[0] + (p[1] - res!.butee[1]) * u[1];
        const g = geoFeatures(geo, xOf, L, res.butee, res.tip);
        perceptrons.remember(image.id, { geo: g });
        const appris = (nom: string) => (perceptrons.updates('geometrie', nom) ? perceptrons.predict('geometrie', nom, g) : null);
        const wb = geo.butee ? poidsGeo(geo.butee.score, g[6], appris('butee')) : 0;
        const wp = geo.pointe ? poidsGeo(geo.pointe.score, g[7], appris('pointe')) : 0;
        const mix = (a: Point, b: Point, w: number): Point => [a[0] + w * (b[0] - a[0]), a[1] + w * (b[1] - a[1])];
        if (wb > 0 || wp > 0) {
          const butee = wb > 0 ? mix(res.butee, geo.butee!.point, wb) : res.butee;
          const tip = wp > 0 ? mix(res.tip, geo.pointe!.point, wp) : res.tip;
          const ends = scaleFromEnds(seg, butee, tip, null, 'butee');
          if (ends) res = { ...res, butee, tip, ends };
        }
        void learning.annotate(image.id, {
          geometrie: {
            tete: geo.tete ? `${geo.tete.forme} (${geo.tete.score})` : null,
            trou: geo.trou,
            butee: geo.butee ? `${geo.butee.forme} (${geo.butee.score}), poids ${Math.round(wb * 100)} %` : null,
            pointe: geo.pointe ? `${geo.pointe.forme} (${geo.pointe.score}), poids ${Math.round(wp * 100)} %` : null,
            dents: geo.dents.length,
          },
        });
      }
    }
    // Gabarit du catalogue (ébauche mesurée en taille réelle sur une page) : posé sur la silhouette par force brute, il
    // replace le cran de butée et la pointe, et donne le dos (base de lame) et le haut de lame de l'ébauche. Pas sur une
    // page du catalogue elle-même (c'est elle qui fait le gabarit).
    if (res && f && !image.page) {
      const liste = gabarits.list();
      const t0 = performance.now();
      const g = liste.length ? placerGabarit(seg, f, res.butee, res.tip, liste) : null;
      if (g) {
        const ends = scaleFromEnds(seg, g.butee, g.tip, null, 'butee');
        if (ends) {
          res = {
            ...res,
            brut: { butee: res.butee, tip: res.tip },
            butee: g.butee,
            tip: g.tip,
            ends,
            confidence: Math.max(res.confidence, g.confiance),
            gabarit: { reference: g.reference, cout: g.cout, confiance: g.confiance, pxParMm: g.pxParMm, dos: g.dos, haut: g.haut },
          };
        }
      }
      if (liste.length) void learning.annotate(image.id, { gabarit: g ? { reference: g.reference, cout: g.cout, confiance: g.confiance, ms: Math.round(performance.now() - t0) } : { reference: null, gabarits: liste.length } });
    }
    image.ends = { version: image.version, res };
    if (res?.cran) perceptrons.remember(image.id, { marche: res.cran.features, ...(res.cran.sousOutils ? { cran10: res.cran.sousOutils } : {}) });
    if (res?.bout) perceptrons.remember(image.id, { bout: res.bout });
    if (res) {
      const count = (k: string) => (res!.marches ?? []).filter((m) => m.kind === k).length;
      void learning.annotate(image.id, {
        butee: { score: res.cran?.score ?? null, confiance: res.confidence, epaulement: res.shoulderFound, alignee: affine, sousOutils: res.cran?.sousOutils ?? null, affinage: res.cran?.affinage ?? null, crans: count('cran'), dents: count('dent'), creux: count('creux') },
        pointe: { bout: res.bout ?? null, raffinePx: Math.round(raffinePx * 100) / 100, nettete: Math.round(nettete) },
      });
    }
    return res;
  }

  /** Repérage géométrique de la clé (formes-cle.json) : éléments, formes reconnues et scores. */
  geometrie(id: string): ReperageGeo | null {
    const image = this.get(id);
    this.endsOf(image);
    return image.geo?.version === image.version ? image.geo.geo : null;
  }

  autoEnds(id: string): KeyEnds & {
    perceptrons?: { buteeFiabilite: number | null; pointeFiabilite: number | null; miroir: number | null; retournee: number | null; echelle: number | null };
  } {
    const found = this.endsOf(this.get(id));
    if (!found) throw new UnprocessableEntityException('Cran de butée et pointe introuvables : aucune clé détectée sur la photo.');
    // Copie : les décalages appris ne modifient pas le résultat mis en cache.
    const res: KeyEnds = { ...found, butee: [...found.butee] as Point, tip: [...found.tip] as Point };
    const cle = this.descriptors(id).cle;
    const dx = res.tip[0] - res.butee[0], dy = res.tip[1] - res.butee[1];
    // Décalage du cran de butée appris des questionnaires (« trop vers la tête / la pointe ») : glissé le long de la clé.
    const off = learning.buteeOffset(cle);
    // Outil 5 : perceptrons de la pointe nourris par la forme du bout.
    const bout = res.bout;
    const tipOff = bout && perceptrons.updates('pointe', 'decalage') ? perceptrons.predict('pointe', 'decalage', bout) : 0;
    if (off) res.butee = [res.butee[0] + off * dx, res.butee[1] + off * dy];
    if (tipOff) res.tip = [res.tip[0] + tipOff * dx, res.tip[1] + tipOff * dy];
    const p = (outil: string, nom = 'fiabilite') => (cle && perceptrons.updates(outil, nom) ? Math.round(perceptrons.predict(outil, nom, cle) * 1000) / 1000 : null);
    const bf = p('butee');
    const pf = bout && perceptrons.updates('pointe', 'fiabilite') ? Math.round(perceptrons.predict('pointe', 'fiabilite', bout) * 1000) / 1000 : null;
    if (bf !== null) res.confidence = Math.round(((res.confidence + bf) / 2) * 1000) / 1000;
    // Orientation (miroir, retournée) et facteur d'échelle (log) : appliqués par l'app à l'affichage et à l'échelle en mm.
    return {
      ...res,
      perceptrons: { buteeFiabilite: bf, pointeFiabilite: pf, miroir: p('orientation', 'miroir'), retournee: p('orientation', 'retournee'), echelle: p('echelle', 'correction') },
    };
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
    // Bord du détourage repris à la pleine résolution (sous-pixel) : clé détourée plus précise.
    if (seg.scale < 1) refineEdgesFullRes(new Uint8Array(alpha.buffer, alpha.byteOffset, alpha.length), image.rgb, image.width, image.height, seg.scale);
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
    const frame = keyFrame(this.segmentation(id));
    if (!frame) throw new UnprocessableEntityException('Alignement impossible : aucune clé détectée sur la photo.');
    const res = alignKey(image.rgb, image.width, image.height, frame, image.alpha);
    Object.assign(image, { rgb: res.rgb, width: res.width, height: res.height, alpha: res.alpha, version: image.version + 1 });
    image.gray = image.stats = image.seg = image.palette = image.work = undefined;
    void this.persistScan(image);
    return { image: this.info(image), angleDeg: res.angleDeg };
  }

  /**
   * Upload : photo recadrée sur la clé (cadre donné par le premier repérage), puis zone de la clé agrandie en interne
   * (Lanczos 3 + netteté des seuls bords francs, sans API) avant tous les autres outils. Le repérage complet (contours,
   * écart au fond, outil ombre / clé) est ensuite refait sur la zone agrandie : la lame occupe toute la taille de
   * travail, ses bords et ses creux sont lus avec plus de pixels, l'ombre portée est séparée du métal à cette
   * résolution. Nouvelle version de la photo : butée, axe, profil recalculés dessus.
   */
  async cadrerAgrandir(id: string): Promise<{ image: ImageInfo; cadre: { x: number; y: number; w: number; h: number }; facteur: number; moteur: MoteurAgrandissement }> {
    await this.ready(id);
    const image = this.get(id);
    const seg = this.segmentation(id);
    const f = keyFrame(seg);
    if (!f) throw new UnprocessableEntityException('Agrandissement impossible : aucune clé détectée sur la photo.');
    const cadre = cadreCle(seg.labels, seg.width, seg.height, seg.scale, f.componentId, image.width, image.height);
    if (!cadre) throw new UnprocessableEntityException('Agrandissement impossible : cadre de la clé vide.');
    const t0 = performance.now();
    const res = await cadrerEtAgrandir(image.rgb, image.width, image.height, cadre);
    // Page du catalogue : même échelle en mm, rapportée aux pixels de la zone agrandie.
    if (image.page) image.page = { ...image.page, mmPerPx: (image.page.mmPerPx * cadre.w) / res.width };
    Object.assign(image, { rgb: res.rgb, width: res.width, height: res.height, alpha: undefined, version: image.version + 1 });
    image.gray = image.stats = image.seg = image.palette = image.work = image.detourage = undefined;
    // Repérage refait sur la zone agrandie (déjà enregistré pour la photo : pas de second enregistrement).
    this.startBackground(image, false);
    const ms = Math.round(performance.now() - t0);
    void learning.annotate(id, { agrandissement: { cadre, facteur: res.facteur, moteur: res.moteur, ms } });
    void this.persistScan(image);
    return { image: this.info(image), cadre, facteur: res.facteur, moteur: res.moteur };
  }

  /**
   * Gabarit d'une ébauche sur une page du catalogue (échelle de la page connue) : cran de butée et pointe placés
   * automatiquement, cotes et profil mesurés en mm, enregistrés pour la référence donnée.
   */
  async enregistrerGabarit(id: string, reference: string): Promise<Gabarit> {
    await this.ready(id);
    const image = this.get(id);
    if (!image.page) throw new BadRequestException('Gabarit : il faut une page du catalogue (PDF ou page A4 entière), pas une photo.');
    const ends = this.endsOf(image);
    const seg = this.segmentation(id);
    const f = keyFrame(seg);
    if (!ends || !f) throw new UnprocessableEntityException('Gabarit : ébauche introuvable sur la page.');
    const g = mesurerGabarit(seg, f, ends.butee, ends.tip, image.page.mmPerPx, reference);
    if (!g) throw new UnprocessableEntityException('Gabarit : silhouette de l’ébauche illisible.');
    await gabarits.save(g);
    // Les photos déjà placées le sont de nouveau avec ce gabarit.
    for (const im of this.images.values()) if (!im.page && im.ends) im.ends = im.echelle = im.denseCache = undefined;
    return g;
  }

  /** Lot de scans fictifs en cours ou dernier lot (progression rendue au rapport des scans). */
  private lotFictif: LotFictif | null = null;

  etatScansFictifs() {
    return this.lotFictif;
  }

  /**
   * Scans fictifs tirés des gabarits du catalogue (chaque ébauche en taille réelle) : `parEbauche` photos de synthèse
   * par gabarit (creux, échelle, angle, fond tirés au hasard), traitées comme de vrais scans (enregistrées dans
   * cleservia), puis réponses au formulaire déduites de la vérité. Le modèle est réentraîné à la fin si demandé.
   * Tourne en arrière-plan, un scan à la fois (le serveur continue de répondre entre deux).
   */
  lancerScansFictifs(parEbauche: number, reentrainer: boolean, references?: string[]) {
    if (this.lotFictif?.enCours) throw new BadRequestException('Un lot de scans fictifs est déjà en cours.');
    const voulues = references?.length ? new Set(references.map((r) => r.toUpperCase().replace(/[\s\-_./]+/g, ''))) : null;
    const liste = gabarits.list().filter((g) => !voulues || voulues.has(g.reference.toUpperCase().replace(/[\s\-_./]+/g, '')));
    if (!liste.length) throw new BadRequestException('Aucun gabarit : enregistrez d’abord des ébauches depuis les pages du catalogue (outil « Gabarit catalogue »).');
    const lot = { enCours: true, total: liste.length * parEbauche, faits: 0, erreurs: 0, debut: new Date().toISOString(), buteeOk: 0, pointeOk: 0, creuxOk: 0 } as LotFictif;
    this.lotFictif = lot;
    void (async () => {
      const base = Date.now() % 100000;
      for (const g of liste)
        for (let i = 0; i < parEbauche; i++) {
          try {
            const r = await this.unScanFictif(g, base * 31 + i * 7919 + g.reference.length * 104729, `fictif-${g.reference}-${i + 1}.png`);
            if (r.butee === 'ok') lot.buteeOk++;
            if (r.pointe === 'ok') lot.pointeOk++;
            if (r.reperes === 'ok') lot.creuxOk++;
          } catch (e) {
            lot.erreurs++;
            lot.derniere = `${g.reference} : ${(e as Error).message}`;
          }
          lot.faits++;
          await new Promise<void>((res) => setImmediate(res));
        }
      if (reentrainer) lot.reentrainement = await learning.reentrainer('scans-fictifs', true).catch((e: Error) => ({ erreur: e.message }));
      lot.enCours = false;
      lot.fin = new Date().toISOString();
    })();
    return lot;
  }

  /** Un scan fictif : photo de synthèse envoyée comme un scan, placement automatique, vérité → formulaire. */
  private async unScanFictif(g: Gabarit, graine: number, nom: string) {
    const s = scanFictif(g, graine);
    const png = await sharp(Buffer.from(s.rgb.buffer, s.rgb.byteOffset, s.rgb.length), { raw: { width: s.width, height: s.height, channels: 3 } })
      .png({ compressionLevel: 6 })
      .toBuffer();
    const info = await this.add(png);
    const id = info.id;
    const v = s.verite;
    void learning.annotate(id, { fileName: nom, fictif: { reference: g.reference, pxParMm: v.pxParMm, angleDeg: v.angleDeg, creux: v.creux } });
    await this.ready(id);
    const image = this.get(id);
    // La photo garde ses dimensions (pas de réduction) : la vérité, en px de la photo de synthèse, reste juste.
    if (image.width !== s.width) throw new Error('photo réduite à l’envoi');
    const e = this.endsOf(image);
    // Butée et pointe des OUTILS (avant le gabarit, qui viendrait de la même ébauche) : ce sont elles qui sont jugées.
    const trouve = e ? (e.brut ?? { butee: e.butee, tip: e.tip }) : null;
    let creux: number | null = null;
    const axe = this.axeOf(id);
    if (axe) {
      try {
        creux = this.dense(id, { origin: axe.origin, u: axe.u, n: axe.n, lengthPx: axe.lengthPx, mmPerPx: null, mmPerPxY: null }).creux.length;
      } catch {
        creux = null;
      }
    }
    const r = reponsesFictives(v, trouve ? { butee: trouve.butee, pointe: trouve.tip } : null, creux);
    await learning.enregistrerVeriteFictive(id, r);
    // Photo de synthèse retirée de la mémoire : elle est enregistrée dans cleservia.
    this.images.delete(id);
    return r;
  }

  /** Échelle de la page du catalogue (mm/px), null pour une photo. */
  pageMmPerPx(id: string): number | null {
    return this.get(id).page?.mmPerPx ?? null;
  }

  /**
   * Mise à l'échelle (facteur 0,25 à 4) : sert à mettre recto et verso à la même échelle à l'écran
   * (même longueur de clé en pixels). Détourage et analyses recalculés.
   */
  async resize(id: string, factor: number): Promise<ImageInfo> {
    if (!Number.isFinite(factor) || factor < 0.25 || factor > 4) throw new BadRequestException('Facteur invalide (0,25 à 4).');
    const image = this.get(id);
    await this.ready(id);
    // Upscale borné : 6 000 px au plus sur le grand côté (mémoire du serveur).
    const k = factor > 1 ? Math.min(factor, 6000 / Math.max(image.width, image.height)) : factor;
    if (k <= 1.001 && factor > 1) throw new BadRequestException('Photo déjà à la taille maximale (6 000 px).');
    const width = Math.max(1, Math.round(image.width * k));
    const height = Math.max(1, Math.round(image.height * k));
    const up = k > 1;
    const raw = (data: Uint8Array, channels: 1 | 3) => {
      let p = sharp(Buffer.from(data.buffer, data.byteOffset, data.length), { raw: { width: image.width, height: image.height, channels } }).resize(width, height, {
        fit: 'fill',
        // Agrandissement : Lanczos 3 puis netteté légère sur la photo (bords des dents plus francs).
        kernel: 'lanczos3',
      });
      if (up && channels === 3) p = p.sharpen({ sigma: 0.8 * k, m1: 0.5, m2: 1.5 });
      return p.raw().toBuffer();
    };
    const rgb = await raw(image.rgb, 3);
    const alpha = image.alpha ? await raw(image.alpha, 1) : undefined;
    // Masque agrandi : bord repris à la nouvelle résolution (détourage précis).
    if (up && alpha) refineEdgesFullRes(new Uint8Array(alpha.buffer, alpha.byteOffset, alpha.length), new Uint8Array(rgb.buffer, rgb.byteOffset, rgb.length), width, height, 1 / k);
    if (image.page) image.page = { ...image.page, mmPerPx: (image.page.mmPerPx * image.width) / width };
    Object.assign(image, {
      rgb: new Uint8Array(rgb.buffer, rgb.byteOffset, rgb.length),
      alpha: alpha ? new Uint8Array(alpha.buffer, alpha.byteOffset, alpha.length) : undefined,
      width,
      height,
      version: image.version + 1,
    });
    image.gray = image.stats = image.seg = image.palette = image.work = undefined;
    void this.persistScan(image);
    return this.info(image);
  }

  /** Rotation de 90° (sens horaire ou antihoraire), même convention que cv2.rotate. */
  /**
   * Retourne la clé (dents de l'autre côté) quand l'orientation automatique s'est trompée : la photo ne change pas, le
   * repère de la clé est inversé et tout est recalculé (nouvelle version : butée, axe, profil, orientation).
   */
  retourner(id: string): ImageInfo & { inverserDents: boolean } {
    const image = this.get(id);
    image.inverserDents = !image.inverserDents;
    image.version += 1;
    image.seg = undefined;
    void learning.annotate(id, { orientation: { retourneeParUtilisateur: image.inverserDents } });
    return { ...this.info(image), inverserDents: image.inverserDents };
  }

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
    image.gray = image.stats = image.seg = image.palette = image.work = undefined;
    void this.persistScan(image);
    return this.info(image);
  }

  private bytes(): number {
    let total = 0;
    for (const img of this.images.values())
      total += img.rgb.length + (img.gray?.data.length ?? 0) + (img.alpha?.length ?? 0) + (img.encoded?.jpeg?.length ?? 0) + (img.encoded?.cutout?.length ?? 0) + 0;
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
