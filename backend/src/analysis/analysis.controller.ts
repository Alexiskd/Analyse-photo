import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UnprocessableEntityException,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';

/** Scans : aucune copie gardée par le navigateur (cache HTTP désactivé), ils ne sont stockés que dans cleservia. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const imageCache = (res: Response, _v?: string) => res.setHeader('Cache-Control', 'no-store');
import { ImageStoreService } from './image-store.service';

import { analyze } from './analysis.logic';
import type { Gabarit } from './mesure/gabarit';
import { gabarits } from './references/gabarit-store';
import { Blank, extractBlank } from './references/blank';
import { Bitting, readBitting } from './mesure/bitting';
import { AutoScale, MeasureOptions, autoScale, measure } from './mesure/measure';
import { Pose, estimatePose } from './mesure/pose';
import { KeyFrame, keyFrame, snapMarker } from './mesure/segmentation';
import { ScaleEnds } from './mesure/scale-ends';
import { KeyEnds, bottomTangent, dosLame, headBottomOffset } from './mesure/key-ends';
import { perceptrons } from './apprentissage/perceptrons';
import { learning } from './apprentissage/learning-store';
import { DenseProfile } from './mesure/dense-profile';
import { Palette } from './mesure/palette';
import { AnalyzeRequest, AnalyzeResult, ImageInfo, Point } from './analysis.types';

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
    const added = await this.store.add(file.buffer);
    await this.store.ready(added.id);
    const image = this.store.info(this.store.get(added.id));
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
  constructor(private readonly store: ImageStoreService) {
    // Gabarits du catalogue en mémoire avant les premiers placements.
    void gabarits.load();
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 80 * 1024 * 1024 } }))
  upload(@UploadedFile() file?: Express.Multer.File, @Body() body: { pageLargeurMm?: string; pageHauteurMm?: string } = {}): Promise<ImageInfo> {
    if (!file?.buffer?.length) throw new BadRequestException('Aucune photo reçue');
    // Page du catalogue rendue depuis un PDF : dimensions de la page en mm (références en taille réelle).
    const l = Number(body?.pageLargeurMm), h = Number(body?.pageHauteurMm);
    const pageMm = l > 0 && l < 2000 && h > 0 && h < 2000 ? { largeur: l, hauteur: h } : null;
    // Réponse immédiate (photo affichée) ; repérage de la clé préparé en arrière-plan.
    return this.store.add(file.buffer, pageMm).then((info) => {
      this.store.warm(info.id);
      return info;
    });
  }

  /** Palette couleur clé / ombre / fond et booléen « ombre présente ». */
  @Get(':id/palette')
  palette(@Param('id', ParseUUIDPipe) id: string): Palette {
    return this.store.palette(id);
  }

  /** Sorties de tous les perceptrons des outils pour cette photo (descripteurs photo, clé et type). */
  @Get(':id/perceptrons')
  async perceptronsOf(@Param('id', ParseUUIDPipe) id: string) {
    await learning.load();
    const d = { ...((await perceptrons.descripteurs(id)) ?? {}), ...this.store.descriptors(id) };
    return perceptrons.list(d);
  }

  /**
   * Préparation de l'étape 3 (orientation) en UN seul aller-retour : repère de la clé (avec le bas de la tête) et
   * cran de butée / pointe automatiques (null si introuvables), calculés sur la segmentation déjà prête.
   */
  @Get(':id/placement')
  async placement(@Param('id', ParseUUIDPipe) id: string) {
    const seg = this.store.segmentation(id);
    const f = keyFrame(seg);
    if (!f) throw new UnprocessableEntityException('Aucune clé détectée sur la photo.');
    let ends: ReturnType<ImageStoreService['autoEnds']> | null = null;
    try {
      ends = this.store.autoEnds(id);
    } catch {
      ends = null;
    }
    // Outil 3 : orientation d'affichage alignée sur le dos de la lame (pointe à droite, dents en haut).
    const affichage = this.store.orientation(id, ends);
    // Outil 6 : axe X prêt à l'emploi (dos de la lame, bas de la tête, cran de butée → pointe).
    const axe = this.store.axeOf(id);
    // Lot 8 : échelle en mm dans le même appel (référence reconnue + deux cotes, écart X / Y).
    const echelle = await this.store.echelleOf(id).catch(() => null);
    // Lot 9 : profil dense préparé dans le cache juste après la réponse (même axe, même échelle que le navigateur).
    // Tout en px par défaut (l'échelle se saisit dans les repères) : profil préparé en px, comme le demande le navigateur.
    this.store.warmDense(id, null);
    return { frame: { ...f, headBottom: headBottomOffset(seg, f) }, ends, affichage, axe, echelle, detourageMs: this.store.info(this.store.get(id)).detourageMs ?? null, detourage: this.store.info(this.store.get(id)).detourage ?? null };
  }

  /** Cran de butée et pointe placés automatiquement, avec les axes X,Y correspondants. */
  @Get(':id/key-ends')
  keyEnds(@Param('id', ParseUUIDPipe) id: string): KeyEnds {
    return this.store.autoEnds(id);
  }

  /**
   * Profil dense : body { origin, u, n, lengthPx, stepPx?, mmPerPx?, mmPerPxY? } (axes X,Y du cran de butée à la pointe).
   * Un repère parallèle à Y par pas, de l'axe X au contour des entailles ; creux (nombre, profondeurs) et statistiques.
   */
  @Post(':id/dense-profile')
  dense(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>): DenseProfile {
    const pt = (v: unknown): v is Point => Array.isArray(v) && v.length === 2 && v.every((c) => typeof c === 'number' && Number.isFinite(c));
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    const { origin, u, n } = body ?? {};
    const lengthPx = num(body?.lengthPx);
    if (!pt(origin) || !pt(u) || !pt(n) || !lengthPx || lengthPx <= 0) throw new BadRequestException('origin, u, n ([x, y]) et lengthPx attendus.');
    return this.store.dense(id, { origin, u, n, lengthPx, stepPx: num(body.stepPx), mmPerPx: num(body.mmPerPx) ?? null, mmPerPxY: num(body.mmPerPxY) ?? null });
  }

  /**
   * Axe X collé à la clé : body { origin, u, n } → décalage le long de n (px) qui rend l'axe tangent au bas de la tête.
   */
  /**
   * Outil de détection de la tête : body { origin, u, n } (repère de l'échelle) → bords haut et bas de la tête,
   * droites t = a + b·s. Le bord bas donne l'axe X (inclinaison b, décalage a le long de n).
   */
  /** Dos de la lame (droite t = a + b·s dans le repère donné) : direction de la clé et départ du profil dense. */
  /** Repérage géométrique : tête, butée, lame, dents, pointe avec leur forme (formes-cle.json) et leur score. */
  @Get(':id/geometrie')
  async geometrie(@Param('id', ParseUUIDPipe) id: string) {
    await this.store.ready(id);
    return { geometrie: this.store.geometrie(id) };
  }

  @Post(':id/blade-back')
  async bladeBack(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>): Promise<{ a: number; b: number; colonnes: number }> {
    const pt = (v: unknown): v is Point => Array.isArray(v) && v.length === 2 && v.every((c) => typeof c === 'number' && Number.isFinite(c));
    const { origin, u, n } = body ?? {};
    if (!pt(origin) || !pt(u) || !pt(n)) throw new BadRequestException('origin, u, n ([x, y]) attendus.');
    await this.store.ready(id);
    const r = dosLame(this.store.segmentation(id), origin, u, n);
    if (!r) throw new UnprocessableEntityException('Dos de la lame non détecté.');
    return r;
  }
  /**
   * Dos de la lame ajusté par itérations EN UN SEUL APPEL (jusqu'à 4 passes, chacune relisant le dos dans le repère
   * corrigé, arrêt sous 0,03°) : le navigateur faisait un aller-retour par passe. Rend le repère final.
   */
  @Post(':id/blade-back-aligne')
  async bladeBackAligne(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>): Promise<{ origin: Point; u: Point; n: Point; colonnes: number; passes: number }> {
    const pt = (v: unknown): v is Point => Array.isArray(v) && v.length === 2 && v.every((c) => typeof c === 'number' && Number.isFinite(c));
    const b0 = body ?? {};
    if (!pt(b0.origin) || !pt(b0.u) || !pt(b0.n)) throw new BadRequestException('origin, u, n ([x, y]) attendus.');
    await this.store.ready(id);
    const seg = this.store.segmentation(id);
    const lu = Math.hypot(b0.u[0], b0.u[1]) || 1, ln = Math.hypot(b0.n[0], b0.n[1]) || 1;
    let origin: Point = b0.origin, u: Point = [b0.u[0] / lu, b0.u[1] / lu], n: Point = [b0.n[0] / ln, b0.n[1] / ln];
    let colonnes = 0, passes = 0;
    for (; passes < 4; passes++) {
      const r = dosLame(seg, origin, u, n);
      if (!r || !Number.isFinite(r.a) || !Number.isFinite(r.b)) break;
      colonnes = r.colonnes;
      const lb = Math.hypot(u[0] + r.b * n[0], u[1] + r.b * n[1]) || 1;
      const ub: Point = [(u[0] + r.b * n[0]) / lb, (u[1] + r.b * n[1]) / lb];
      let nb: Point = [-ub[1], ub[0]];
      if (nb[0] * n[0] + nb[1] * n[1] < 0) nb = [-nb[0], -nb[1]];
      origin = [origin[0] + r.a * n[0], origin[1] + r.a * n[1]];
      u = ub;
      n = nb;
      if (Math.abs(Math.atan(r.b)) < 0.0005) {
        passes++;
        break;
      }
    }
    if (!colonnes) throw new UnprocessableEntityException('Dos de la lame non détecté.');
    return { origin, u, n, colonnes, passes };
  }


  @Post(':id/axis-tangent')
  axisTangent(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>): { offset: number } {
    const pt = (v: unknown): v is Point => Array.isArray(v) && v.length === 2 && v.every((c) => typeof c === 'number' && Number.isFinite(c));
    const { origin, u, n } = body ?? {};
    if (!pt(origin) || !pt(u) || !pt(n)) throw new BadRequestException('origin, u, n ([x, y]) attendus.');
    const offset = bottomTangent(this.store.segmentation(id), origin, u, n);
    if (offset === null) throw new UnprocessableEntityException('Aucune clé détectée sur la photo.');
    // Axe X affiné par le perceptron « axe/decalage » (questionnaire « Axe X »).
    return { offset: Math.round((offset + this.store.axisOffset(id)) * 100) / 100 };
  }

  @Get(':id')
  async image(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
    @Query('format') format?: string,
    @Query('v') v?: string,
  ): Promise<StreamableFile> {
    imageCache(res, v);
    const fmt = format === 'png' ? 'png' : 'jpeg';
    return new StreamableFile(await this.store.encode(id, fmt), { type: `image/${fmt}` });
  }

  @Get(':id/cutout')
  async cutout(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response, @Query('v') v?: string): Promise<StreamableFile> {
    imageCache(res, v);
    return new StreamableFile(await this.store.cutout(id), { type: 'image/png' });
  }

  /**
   * Masque du détourage (PNG gris + alpha à la taille de travail, quelques Ko) : le navigateur le pose
   * sur la photo déjà chargée. Mis à l'échelle de la photo par le navigateur.
   */
  @Get(':id/mask')
  async mask(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response, @Query('v') v?: string): Promise<StreamableFile> {
    imageCache(res, v);
    const m = await this.store.mask(id);
    return new StreamableFile(m.png, { type: 'image/png' });
  }

  /** Axes X,Y de la clé (croix latine) : X sur le dos de la lame vers la pointe, Y perpendiculaire. */
  @Get(':id/key-frame')
  frame(@Param('id', ParseUUIDPipe) id: string): KeyFrame & { headBottom: number | null } {
    const seg = this.store.segmentation(id);
    const res = keyFrame(seg);
    if (!res) throw new UnprocessableEntityException('Aucune clé détectée sur la photo.');
    // Bas de la tête (décalage le long de Y depuis l'origine) : l'axe X et le bas des repères s'y posent,
    // pas sur l'ombre portée sous la lame.
    return { ...res, headBottom: headBottomOffset(seg, res) };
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
    const scale = autoScale(this.store.gray(id), seg, options(mmPerPx ?? this.page(id), keyLengthMm));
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
   * sinon page du catalogue (210 × 297 mm, taille réelle), sinon aucune (valeurs en px seulement).
   */
  @Get(':id/blank')
  blank(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('mmPerPx') mmPerPx?: string,
    @Query('keyLengthMm') keyLengthMm?: string,
  ): Blank {
    const res = measure(this.store.gray(id), this.store.segmentation(id), options(mmPerPx ?? this.page(id), keyLengthMm)).blank;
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

  /** Échelle automatique seule : mm/px fourni, sinon page du catalogue (taille réelle), sinon longueur de clé fournie. */
  @Get(':id/scale')
  scale(@Param('id', ParseUUIDPipe) id: string, @Query('mmPerPx') mmPerPx?: string, @Query('keyLengthMm') keyLengthMm?: string): AutoScale {
    const page = mmPerPx ? undefined : this.page(id);
    const res = autoScale(this.store.gray(id), this.store.segmentation(id), options(mmPerPx ?? page, keyLengthMm));
    return page ? { ...res, message: `Échelle de la page du catalogue (210 × 297 mm, taille réelle) : ${(Number(page) * 1000).toFixed(1)} µm/px.` } : res;
  }

  /**
   * Gabarit d'ébauche depuis une page du catalogue (210 × 297 mm, taille réelle) : body { reference }. Cotes et profil
   * mesurés en mm, enregistrés dans cleservia ; ils servent ensuite à placer cran, pointe, dos et haut de lame des photos.
   */
  @Post(':id/gabarit')
  gabarit(@Param('id', ParseUUIDPipe) id: string, @Body() body: { reference?: unknown }): Promise<Gabarit> {
    const ref = typeof body?.reference === 'string' ? body.reference.trim() : '';
    if (!/^[\p{L}\p{N} ._\-/]{2,40}$/u.test(ref)) throw new BadRequestException('Référence attendue (2 à 40 caractères).');
    return this.store.enregistrerGabarit(id, ref);
  }

  /** Échelle de la page du catalogue (chaîne, comme une valeur de requête), undefined pour une photo. */
  private page(id: string): string | undefined {
    const mm = this.store.pageMmPerPx(id);
    return mm ? String(mm) : undefined;
  }

  /** Ébauche détourée, recadrée sur la clé (PNG à fond transparent). */
  @Get(':id/blank/png')
  @Header('Cache-Control', 'no-store')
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
  snap(@Param('id', ParseUUIDPipe) id: string, @Body() body: { point?: unknown }): { segment: [Point, Point]; fiabilite: number | null } {
    if (!isPoint(body?.point)) throw new BadRequestException('point invalide');
    const res = snapMarker(this.store.segmentation(id), this.store.gray(id), body.point);
    if (!res) throw new UnprocessableEntityException('Aucun contour de clé sous ce point : cliquez sur la lame.');
    // Perceptron « reperes/accroche » : fiabilité de l'accrochage pour cette photo (null tant qu'il n'a rien appris).
    const cle = this.store.descriptors(id).cle;
    const fiabilite = cle && perceptrons.updates('reperes', 'accroche') ? Math.round(perceptrons.predict('reperes', 'accroche', cle) * 1000) / 1000 : null;
    return { segment: res.segment, fiabilite };
  }

  /** Mise à l'échelle { factor } (recto et verso à la même échelle à l'écran). */
  @Post(':id/resize')
  resize(@Param('id', ParseUUIDPipe) id: string, @Body() body: { factor?: unknown }): Promise<ImageInfo> {
    if (typeof body?.factor !== 'number') throw new BadRequestException('factor (nombre) attendu.');
    return this.store.resize(id, body.factor);
  }

  /** Upload : photo recadrée sur la clé puis zone agrandie en interne (sans API) ; repérage refait dessus. */
  @Post(':id/cadrer-agrandir')
  async cadrerAgrandir(@Param('id', ParseUUIDPipe) id: string) {
    const res = await this.store.cadrerAgrandir(id);
    this.store.warm(id);
    return res;
  }

  /** Alignement : dents au nord, lame horizontale, recadrage autour de la clé. */
  @Post(':id/align')
  align(@Param('id', ParseUUIDPipe) id: string): { image: ImageInfo; angleDeg: number } {
    const res = this.store.align(id);
    this.store.warm(id);
    return res;
  }

  /** Clé retournée par l'utilisateur (dents de l'autre côté) : repère inversé, tout est recalculé. */
  @Post(':id/retourner')
  async retourner(@Param('id', ParseUUIDPipe) id: string) {
    await this.store.ready(id);
    return this.store.retourner(id);
  }

  @Post(':id/rotate')
  rotate(@Param('id', ParseUUIDPipe) id: string, @Body() body: { clockwise?: unknown }): ImageInfo {
    if (typeof body?.clockwise !== 'boolean') throw new BadRequestException('clockwise invalide');
    return this.store.rotate(id, body.clockwise);
  }

  @Post(':id/analyze')
  analyze(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>): AnalyzeResult {
    const request = parseAnalyze(body);
    return analyze(this.store.gray(id), this.store.stats(id), request);
  }
}

/** Gabarits d'ébauches tirés des pages du catalogue : liste et suppression. */
@Controller('api/gabarits')
export class GabaritsController {
  constructor(private readonly store: ImageStoreService) {}

  /**
   * Scans fictifs tirés des gabarits (chaque ébauche du catalogue en taille réelle) : body { parEbauche (1 à 5),
   * reentrainer?, references? }. Lancés en arrière-plan ; progression par GET.
   */
  @Post('scans-fictifs')
  async scansFictifs(@Body() b: { parEbauche?: unknown; reentrainer?: unknown; references?: unknown }) {
    await gabarits.load();
    const n = typeof b?.parEbauche === 'number' && Number.isInteger(b.parEbauche) ? b.parEbauche : 1;
    if (n < 1 || n > 5) throw new BadRequestException('parEbauche : 1 à 5.');
    const refs = Array.isArray(b?.references) ? b.references.filter((r): r is string => typeof r === 'string').slice(0, 200) : undefined;
    return this.store.lancerScansFictifs(n, b?.reentrainer !== false, refs);
  }

  @Get('scans-fictifs')
  etatScansFictifs() {
    return this.store.etatScansFictifs();
  }

  @Get()
  async list() {
    await gabarits.load();
    return gabarits.list().map(({ reference, longueurMm, largeurMm, teteMm, cranMm }) => ({ reference, longueurMm, largeurMm, teteMm, cranMm }));
  }

  @Delete(':reference')
  async remove(@Param('reference') reference: string) {
    return { supprime: await gabarits.remove(reference) };
  }
}
