import { BadRequestException, Body, Controller, Delete, Get, Header, NotFoundException, Param, ParseUUIDPipe, Post, Query, StreamableFile } from '@nestjs/common';
import { imageMime, learning, Placement, ScanForm, Verdict } from './learning-store';
import { perceptrons } from './perceptrons';
import type { EchelleQuery } from '../mesure/echelle-estimee';
import { fabRefs } from '../references/fab-ref-store';

const ECARTS = ['petit', 'moyen', 'grand'] as const;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Infos accompagnant un scan : 20 champs au plus, texte court, nombres et booléens seulement. */
function cleanInfo(info: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!info || typeof info !== 'object') return out;
  for (const [k, v] of Object.entries(info).slice(0, 20)) {
    if (!/^[\w]{1,40}$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 120);
    else if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/**
 * Mesures d'un placement (unité, échelles, référence, statistiques, creux) : objet JSON de 64 Ko au plus, sans
 * fonction ni prototype ; nombres arrondis au millième.
 */
function cleanMesures(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const round = (x: unknown, depth: number): unknown => {
    if (depth > 4) return null;
    if (typeof x === 'number') return Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null;
    if (typeof x === 'string') return x.slice(0, 120);
    if (typeof x === 'boolean' || x === null) return x;
    if (Array.isArray(x)) return x.slice(0, 60).map((y) => round(y, depth + 1));
    if (typeof x === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, y] of Object.entries(x as Record<string, unknown>).slice(0, 40)) if (/^[\w]{1,40}$/.test(k)) o[k] = round(y, depth + 1);
      return o;
    }
    return null;
  };
  const out = round(v, 0) as Record<string, unknown>;
  return JSON.stringify(out).length <= 65536 ? out : null;
}

/** Mesures d'une clé pour l'échelle estimée (nombres bornés, type connu) ; null sans longueur en px. */
function echelleQuery(b: Record<string, unknown> | undefined): EchelleQuery | null {
  const n = (v: unknown, min: number, max: number) => {
    const x = Number(v);
    return v !== undefined && v !== null && v !== '' && Number.isFinite(x) && x >= min && x <= max ? x : null;
  };
  const longueurPx = n(b?.longueurPx, 1, 100000);
  if (!longueurPx) return null;
  return {
    longueurPx,
    largeurPx: n(b?.largeurPx, 1, 100000),
    cleType: b?.cleType === 'taillee' || b?.cleType === 'ebauche' ? b.cleType : null,
    nbProfils: n(b?.nbProfils, 1, 2),
    photoW: n(b?.photoW, 1, 100000),
    photoH: n(b?.photoH, 1, 100000),
  };
}

/** Base cleservia : réglages ajustés par les avis et questionnaires de l'utilisateur sur le détourage. */
@Controller('api/learning')
export class LearningController {
  /** Banque de perceptrons des outils : poids, biais, nombre d'apprentissages et description de chaque neurone. */
  @Get('perceptrons')
  async perceptronBank() {
    await learning.load();
    return perceptrons.list();
  }

  /** Lot 13 : seuils du contrôle qualité fait dans le navigateur (appris par cleservia). */
  @Get('seuils-photo')
  async seuilsPhoto() {
    await learning.load();
    return learning.seuilsPhoto();
  }

  /** Lot 13 : mesure de qualité faite dans le navigateur sur l'aperçu, enregistrée avec la photo. */
  @Post(':imageId/qualite')
  async qualite(@Param('imageId', ParseUUIDPipe) imageId: string, @Body() b: Record<string, unknown>) {
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
    const q = {
      nettete: n(b?.nettete), sombre: n(b?.sombre), reflets: n(b?.reflets), luminosite: n(b?.luminosite), anisotropie: n(b?.anisotropie),
      floue: b?.floue === true, bougee: b?.bougee === true, tropSombre: b?.tropSombre === true, tropReflets: b?.tropReflets === true, ms: n(b?.ms),
    };
    await learning.annotate(imageId, { qualiteNavigateur: q });
    return { ok: true };
  }

  @Get()
  async info() {
    await learning.load();
    return learning.info();
  }

  /** Historique immuable des poids (?limit=50). */
  @Get('ponderations')
  ponderations(@Query('limit') limit?: string) {
    return learning.history(Number(limit) || 50);
  }

  /** Derniers questionnaires remplis (?limit=50). */
  @Get('questionnaires')
  questionnaires(@Query('limit') limit?: string) {
    return learning.questionnaires(Number(limit) || 50);
  }

  /** Tableau de bord du modèle (précision mesurée, évolution des réglages). */
  @Get('stats')
  stats() {
    return learning.stats();
  }

  /** Taille de la base et lignes par table. */
  @Get('usage')
  usage() {
    return learning.usage();
  }

  /** Placement d'un scan (butée, pointe, axes, repères, creux) → table placements. */
  @Post(':imageId/placement')
  placement(@Param('imageId', ParseUUIDPipe) imageId: string, @Body() b: Record<string, unknown>) {
    const pt = (v: unknown) => (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? (v as number[]).map((x) => Math.round(x * 100) / 100) : null);
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
    const creux = Array.isArray(b?.creux)
      ? (b.creux as Array<Record<string, unknown>>).slice(0, 40).map((c) => ({ x: n(c?.x) ?? 0, profondeur: n(c?.profondeur) ?? 0 }))
      : [];
    const p: Placement = {
      butee: pt(b?.butee), pointe: pt(b?.pointe), origine: pt(b?.origine), u: pt(b?.u), n: pt(b?.n),
      longueurPx: n(b?.longueurPx), angleDeg: n(b?.angleDeg), miroir: b?.miroir === true,
      hauteurDentsPx: n(b?.hauteurDentsPx), cotePlatPx: n(b?.cotePlatPx), creux, reperes: n(b?.reperes),
      mesures: cleanMesures(b?.mesures),
    };
    return learning.placement(imageId, p);
  }

  /**
   * Profondeur des creux en mm des scans enregistrés (?limit=500 ; ?limit=all : tous). ?format=csv : fichier CSV
   * (séparateur « ; », virgule décimale, une colonne par creux) à ouvrir dans Excel.
   */
  @Get('profondeurs')
  async depths(@Query('limit') limit?: string, @Query('format') format?: string) {
    // Fabricant et référence saisis par l'utilisateur (table fabricant_references) : ils font foi pour la référence.
    const brut = await learning.depths(limit === 'all' || limit === '0' ? 0 : Number(limit) || 500);
    const refs = await fabRefs.desScans(brut.map((r) => r.id)).catch(() => new Map());
    const rows = brut.map((r) => {
      const f = refs.get(r.id);
      return f ? { ...r, reference: f.reference, fabRef: { cle: f.cle, fabricant: f.fabricant, reference: f.reference, scans: f.scans } } : { ...r, fabRef: null };
    });
    if (format !== 'csv') return rows;
    const max = rows.reduce((m, r) => Math.max(m, r.profondeursMm.length), 0);
    const cell = (v: string | null) => (v === null ? '' : /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const mm = (v: number | null | undefined) => (typeof v === 'number' ? v.toFixed(2).replace('.', ',') : '');
    const head = ['date', 'fabricant', 'reference', 'fichier', 'type', ...Array.from({ length: max }, (_, i) => `creux ${i + 1} (mm)`)].join(';');
    const lines = rows.map((r) => [r.createdAt, cell(r.fabRef?.fabricant || null), cell(r.reference), cell(r.fichier), cell(r.cleType), ...Array.from({ length: max }, (_, i) => mm(r.profondeursMm[i]))].join(';'));
    return new StreamableFile(Buffer.from('\ufeff' + [head, ...lines].join('\r\n'), 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="profondeurs-creux-mm.csv"',
    });
  }

  /** Nombre de lignes de chaque table de la base (rapport des scans). */
  @Get('base')
  async base() {
    const [tables, usage] = await Promise.all([learning.tableCounts(), learning.usage()]);
    return { tables, ...usage };
  }

  /** Tout ce qui est enregistré pour un scan : photo, placement (mesures complètes), questionnaires. */
  @Get('scans/:imageId')
  async scan(@Param('imageId', ParseUUIDPipe) imageId: string) {
    const d = await learning.scanDetail(imageId);
    if (!d.photo && !d.placement && !d.questionnaires.length) throw new NotFoundException('Scan non enregistré.');
    return d;
  }

  /** Photo d'un scan enregistré : aperçu compressé (WebP), sinon photo complète (WebP ou JPEG pour les anciens scans). */
  @Get('photos/:imageId/image')
  @Header('Cache-Control', 'no-store')
  async photoImage(@Param('imageId', ParseUUIDPipe) imageId: string) {
    const img = await learning.photoImage(imageId);
    if (!img) throw new NotFoundException('Photo non enregistrée.');
    return new StreamableFile(img, { type: imageMime(img) });
  }

  /** Sauvegarde des réglages (JSON à télécharger) : tout ce que le modèle a appris, sans aucun scan. */
  @Get('reglages/export')
  async exportReglages() {
    const b = await learning.exportReglages();
    return new StreamableFile(Buffer.from(JSON.stringify(b, null, 1), 'utf8'), {
      type: 'application/json; charset=utf-8',
      disposition: `attachment; filename="reglages-sauvegarde.json"`,
    });
  }

  /** Journal des derniers scans enregistrés dans cleservia (?limit=20, max 100). */
  @Get('photos')
  photos(@Query('limit') limit?: string) {
    return learning.recent(Number(limit) || 20);
  }

  /** Avis sur l'ombre d'une photo : body { verdict: 'ok' | 'ombre' (restée) | 'rogne' (clé rognée) }. */
  @Post(':imageId/feedback')
  async feedback(@Param('imageId', ParseUUIDPipe) imageId: string, @Body() body: { verdict?: string }) {
    const v = body?.verdict;
    if (v !== 'ok' && v !== 'ombre' && v !== 'rogne') throw new BadRequestException("verdict attendu : 'ok', 'ombre' ou 'rogne'.");
    return learning.feedback(imageId, v as Verdict);
  }

  /** Questionnaire rempli après un scan : body { reponses, stats? } ; enregistré (scan_feedback) et appliqué au modèle. */
  @Post(':imageId/form')
  form(@Param('imageId', ParseUUIDPipe) imageId: string, @Body() body: { reponses?: Record<string, unknown>; stats?: Record<string, unknown> }) {
    const r = body?.reponses ?? {};
    const pick = <T extends string>(v: unknown, ok: readonly T[]) => (ok.includes(v as T) ? (v as T) : undefined);
    const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 99 ? Math.round(v) : null);
    const form: ScanForm = {
      cleTypeReel: pick(r.cleTypeReel, ['taillee', 'ebauche', 'inconnu'] as const),
      creuxReel: int(r.creuxReel),
      creuxDetectes: int(r.creuxDetectes),
      ombre: pick(r.ombre, ['ok', 'ombre', 'rogne', 'sans'] as const),
      ombreIntensite: pick(r.ombreIntensite, ECARTS),
      butee: pick(r.butee, ['ok', 'trop-tete', 'trop-pointe'] as const),
      buteeEcart: pick(r.buteeEcart, ECARTS),
      pointe: pick(r.pointe, ['ok', 'courte', 'longue', 'mal'] as const),
      pointeEcart: pick(r.pointeEcart, ECARTS),
      pointeForme: pick(r.pointeForme, ['pointue', 'arrondie', 'coupee'] as const),
      reperes: pick(r.reperes, ['ok', 'faux', 'manquants', 'trop'] as const),
      profondeurs: pick(r.profondeurs, ['justes', 'trop-profondes', 'pas-assez'] as const),
      positionCreux: pick(r.positionCreux, ['ok', 'vers-tete', 'vers-pointe'] as const),
      reperage: pick(r.reperage, ['ok', 'fond', 'rogne'] as const),
      nettete: pick(r.nettete, ['nette', 'legere', 'floue'] as const),
      eclairage: pick(r.eclairage, ['bon', 'sombre', 'surexpose', 'reflets'] as const),
      fond: pick(r.fond, ['clair', 'fonce', 'motif', 'encombre'] as const),
      prise: pick(r.prise, ['face', 'inclinee'] as const),
      marque: typeof r.marque === 'string' ? r.marque.slice(0, 60) : undefined,
      // « Clé réversible » renommée « double profil » (ancien champ encore accepté).
      doubleProfil: pick(r.doubleProfil ?? r.reversible, ['oui', 'non'] as const),
      axeEcart: pick(r.axeEcart, ECARTS),
      axeIncline: pick(r.axeIncline, ['oui', 'non'] as const),
      echelleEcart: pick(r.echelleEcart, ['1', '3', '5'] as const),
      note: typeof r.note === 'number' && r.note >= 1 && r.note <= 5 ? Math.round(r.note) : null,
      profondeursReelles: Array.isArray(r.profondeursReelles)
        ? r.profondeursReelles.slice(0, 20).map((v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 20 ? Math.round(v * 1000) / 1000 : null))
        : undefined,
      qualite: pick(r.qualite, ['bonne', 'floue', 'sombre', 'reflets'] as const),
      orientation: pick(r.orientation, ['ok', 'miroir', 'retournee', 'pointe-haute', 'pointe-basse'] as const),
      orientationEcart: pick(r.orientationEcart, ECARTS),
      miroirApplique: r.miroirApplique === true,
      retourneeApplique: r.retourneeApplique === true,
      axe: pick(r.axe, ['ok', 'trop-haut', 'trop-bas'] as const),
      echelle: pick(r.echelle, ['ok', 'trop-grande', 'trop-petite'] as const),
      priorites: Array.isArray(r.priorites) ? r.priorites.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 40)).slice(0, 10) : [],
      commentaire: typeof r.commentaire === 'string' ? r.commentaire.slice(0, 1000) : undefined,
    };
    return learning.form(imageId, form);
  }

  /** Saisie ou modification de l'utilisateur pour un scan : body { type, details } (64 Ko au plus), journal en base. */
  @Post(':imageId/action')
  async action(@Param('imageId', ParseUUIDPipe) imageId: string, @Body() b: { type?: unknown; details?: unknown }) {
    const type = typeof b?.type === 'string' ? b.type.trim().slice(0, 60) : '';
    if (!type) throw new BadRequestException('type attendu.');
    const details = b?.details ?? null;
    if (JSON.stringify(details).length > 65536) throw new BadRequestException('details trop volumineux (64 Ko au plus).');
    return learning.action(imageId, type, details);
  }

  /** Supprime un scan et toutes ses données en base (photo, placement, questionnaires, échelle, référence). */
  @Delete('scans/:imageId')
  async supprimerScan(@Param('imageId', ParseUUIDPipe) imageId: string) {
    return { supprime: await learning.supprimerScan(imageId) };
  }

  /** Résumé du dernier réentraînement du modèle sur les scans corrigés (perceptron par perceptron). */
  @Get('reentrainement')
  async reentrainement() {
    return { reentrainement: await learning.reentrainement() };
  }

  /** Réadapte maintenant le modèle sur tous les scans corrigés par leur formulaire ; rend le résumé. */
  @Post('reentrainer')
  async reentrainer() {
    return { reentrainement: await learning.reentrainer('reentrainement-manuel', true) };
  }

  /**
   * Échelle estimée d'une clé sans échelle saisie : ?longueurPx (butée → pointe), largeurPx (côté plat → dent la plus
   * haute), cleType, nbProfils, photoW, photoH → mm/px estimé, cotes estimées, incertitude et nombre d'échelles saisies
   * qui ont compté.
   */
  @Get('echelle-estimee')
  async echelleEstimee(@Query() q: Record<string, string>) {
    const query = echelleQuery(q);
    if (!query) throw new BadRequestException('longueurPx attendu.');
    return { estimation: await learning.echelleEstimee(query) };
  }

  /**
   * Échelle saisie par l'utilisateur : body { axe: 'x' | 'y', mm, longueurPx, largeurPx, cleType, nbProfils, photoW,
   * photoH }. Enregistrée et apprise (pondération + perceptron de l'axe) ; rend la nouvelle estimation.
   */
  @Post(':imageId/echelle')
  async echelleSaisie(@Param('imageId', ParseUUIDPipe) imageId: string, @Body() b: Record<string, unknown>) {
    const query = echelleQuery(b);
    const mm = Number(b?.mm);
    if (!query || (b?.axe !== 'x' && b?.axe !== 'y') || !Number.isFinite(mm) || mm <= 0) throw new BadRequestException('axe (x ou y), mm et longueurPx attendus.');
    return learning.echelleSaisie(imageId, b.axe, Math.round(mm * 1000) / 1000, query);
  }

  /** Clé taillée ou ébauche (au moins 2 creux ?) : body = statistiques du profil dense ; type enregistré avec la photo. */
  @Post(':imageId/kind')
  kind(
    @Param('imageId', ParseUUIDPipe) imageId: string,
    @Body() body: { creux?: number; depthMax?: number; depthStd?: number; nominal?: number; removedPercent?: number; info?: Record<string, unknown> },
  ) {
    return learning.kind(imageId, { creux: num(body?.creux), depthMax: num(body?.depthMax), depthStd: num(body?.depthStd), nominal: num(body?.nominal), removedPercent: num(body?.removedPercent) }, cleanInfo(body?.info));
  }
}
