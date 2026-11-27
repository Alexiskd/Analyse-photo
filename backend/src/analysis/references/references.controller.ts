import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ImageStoreService } from '../image-store.service';
import { blankSignature } from './blank-signature';
import { KeyKind, normalizeProfile } from './reference-model';
import { references } from './reference-store';
import { learning } from '../apprentissage/learning-store';

const text = (v: unknown, max = 40) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
/** Nombre fini dans [lo, hi], sinon null. */
const num = (v: unknown, lo: number, hi: number) => {
  const n = typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 1000) / 1000 : null;
};
/** Entier dans [lo, hi], sinon null. */
const int = (v: unknown, lo: number, hi: number) => {
  const n = num(v, lo, hi);
  return n === null ? null : Math.round(n);
};
const kind = (v: unknown): KeyKind | null => (v === 'taillee' || v === 'ebauche' ? v : null);

interface Mesures {
  longueurPx?: unknown;
  largeurPx?: unknown;
  profil?: unknown;
  cleType?: unknown;
  /** Creux détectés (ou corrigés dans le questionnaire) sur la clé scannée. */
  creuxDetectes?: unknown;
  /** Échelle de la photo (mm par px), si connue : dimensions mesurées comparées aux cotes des références. */
  mmPerPx?: unknown;
}

/**
 * Références de clés (base cleservia) : référence, marque, longueur butée → pointe et largeur plat → dent ; chaque clé
 * enregistrée ajoute un profil d'ébauche, et le modèle de reconnaissance retrouve l'ébauche des clés suivantes.
 */
@Controller('api/references')
export class ReferencesController {
  constructor(private readonly store: ImageStoreService) {
    // Chargement au démarrage : importe le catalogue d'ébauches dans cleservia s'il ne l'est pas encore.
    void references.load();
  }

  /** Signatures déjà calculées (photo « id:version ») : la reconnaissance suivante répond sans recalcul. */
  private readonly sigCache = new Map<string, ReturnType<typeof blankSignature>>();

  /** Signature de forme de la clé de la photo (null si la clé n'est pas détectée), mise en cache par version. */
  private async signatureOf(imageId: string) {
    try {
      await this.store.ready(imageId);
      const k = `${imageId}:${this.store.get(imageId).version}`;
      if (!this.sigCache.has(k)) {
        this.sigCache.set(k, blankSignature(this.store.segmentation(imageId), this.store.gray(imageId)));
        if (this.sigCache.size > 50) this.sigCache.delete(this.sigCache.keys().next().value as string);
      }
      return this.sigCache.get(k) ?? null;
    } catch {
      return null;
    }
  }

  /** Lot 7 : signature cran (outil « à cran ») et forme du bout (outil 5), calculées avec le placement. */
  private cranBout(imageId: string): { cran: number[] | null; bout: number[] | null } {
    try {
      const e = this.store.autoEnds(imageId);
      return { cran: e.cran?.features ?? null, bout: e.bout ?? null };
    } catch {
      return { cran: null, bout: null };
    }
  }

  private mesures(b: Mesures) {
    const longueurPx = num(b?.longueurPx, 1, 100000);
    const largeurPx = num(b?.largeurPx, 1, 100000);
    const mmPerPx = num(b?.mmPerPx, 1e-4, 10);
    return {
      longueurPx,
      largeurPx,
      profil: normalizeProfile(b?.profil),
      cleType: kind(b?.cleType),
      creuxDetectes: int(b?.creuxDetectes, 0, 30),
      longueurMm: mmPerPx && longueurPx ? Math.round(longueurPx * mmPerPx * 100) / 100 : null,
      largeurMm: mmPerPx && largeurPx ? Math.round(largeurPx * mmPerPx * 100) / 100 : null,
    };
  }

  /** Références connues (table references_cles). */
  @Get()
  async list() {
    await references.load();
    return { references: await references.list() };
  }

  /** Lecture de référence : ?texte=… → référence connue la plus proche (confusions OCR tolérées). */
  @Get('lecture')
  read(@Query('texte') texte?: string) {
    const t = text(texte, 120);
    if (!t) throw new BadRequestException('texte attendu.');
    return references.read(t);
  }

  /** Reconnaissance de l'ébauche : body = mesures du scan (+ texte lu ou saisi, facultatif). */
  @Post(':imageId/match')
  async match(@Param('imageId', ParseUUIDPipe) imageId: string, @Body() b: Mesures & { texte?: unknown }) {
    const t0 = performance.now();
    const m = this.mesures(b);
    const ratio = m.longueurPx && m.largeurPx ? m.largeurPx / m.longueurPx : null;
    const res = await references.match(
      { signature: await this.signatureOf(imageId), ratio, profil: m.profil, cleType: m.cleType, longueurMm: m.longueurMm, largeurMm: m.largeurMm, creux: m.creuxDetectes, ...this.cranBout(imageId) },
      text(b?.texte, 120),
    );
    const ms = Math.round(performance.now() - t0);
    const top = res.matches[0];
    void learning.annotate(imageId, { reference: { meilleure: top?.libelle ?? null, score: top?.score ?? null, reconnue: !!res.recognized, ms } });
    return { ...res, ms };
  }

  /** Enregistre la clé sous sa référence : body { reference, marque?, longueurMm?, largeurMm?, creux?, + mesures du scan }. */
  @Post(':imageId')
  async add(
    @Param('imageId', ParseUUIDPipe) imageId: string,
    @Body() b: Mesures & { reference?: unknown; marque?: unknown; longueurMm?: unknown; largeurMm?: unknown; creux?: unknown },
  ) {
    const libelle = text(b?.reference);
    if (!libelle || !/^[\w .\-/]+$/.test(libelle)) throw new BadRequestException('Référence attendue (lettres, chiffres, espace, . - / _).');
    const m = this.mesures(b);
    return references.add({
      libelle,
      marque: text(b?.marque),
      // Cotes saisies par l'utilisateur (font foi) ; celles mesurées avec l'échelle de la photo complètent une fiche vide.
      longueurMm: num(b?.longueurMm, 1, 300),
      largeurMm: num(b?.largeurMm, 0.5, 100),
      longueurMesureMm: m.longueurMm,
      largeurMesureMm: m.largeurMm,
      creux: int(b?.creux, 0, 30),
      creuxDetectes: m.creuxDetectes,
      photoId: imageId,
      cleType: m.cleType,
      longueurPx: m.longueurPx,
      largeurPx: m.largeurPx,
      signature: await this.signatureOf(imageId),
      profil: m.profil,
      ...this.cranBout(imageId),
    });
  }

  @Delete(':reference')
  async remove(@Param('reference') reference: string) {
    if (!(await references.remove(reference))) throw new NotFoundException('Référence inconnue.');
    return { removed: reference };
  }
}
