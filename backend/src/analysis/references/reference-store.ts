/**
 * Références de clés dans cleservia : table « references_cles » (référence en clé primaire, marque, longueur
 * butée → pointe et largeur plat → dent en mm, nombre précis de creux : une référence = des cotes et des creux fixes) et table « reference_profils » (un échantillon par clé enregistrée : mesures en px,
 * proportions, signature de forme, profil de l'ébauche). Ces tables ne sont jamais purgées.
 *
 * Poids du modèle de reconnaissance (reference-model.ts) : ligne « reconnaissance » de shadow_model, historique
 * immuable dans « ponderations ». Sans DATABASE_URL : fichier local (REFERENCES_FILE, défaut data/references.json).
 */
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { learning, PgClient } from '../apprentissage/learning-store';
import { BlankSignature } from './blank-signature';
import { CATALOGUE_EBAUCHES, CATALOGUE_SOURCE } from './ebauches-catalogue';
import { KeyKind, REF_FEATURES, REF_PRIOR, RefInfo, RefMatch, RefQuery, RefSample, learnWeights, rankReferences, readReference, refKey } from './reference-model';

export interface NewReference {
  libelle: string;
  marque: string | null;
  /** Cotes saisies : elles font foi pour la référence. */
  longueurMm: number | null;
  largeurMm: number | null;
  /** Cotes mesurées sur la photo (échelle connue) : complètent seulement une fiche sans cotes. */
  longueurMesureMm: number | null;
  largeurMesureMm: number | null;
  /** Nombre précis de creux de la référence (saisi). */
  creux: number | null;
  /** Creux détectés sur la clé scannée. */
  creuxDetectes: number | null;
  photoId: string;
  cleType: KeyKind | null;
  longueurPx: number | null;
  largeurPx: number | null;
  signature: BlankSignature | null;
  profil: number[] | null;
}

interface FileDb {
  model: { weights: number[]; updates: number };
  references: Record<string, RefInfo>;
  /** Catalogues d'ébauches déjà importés. */
  catalogues?: string[];
  samples: Array<RefSample & { photoId: string; createdAt: string; longueurPx: number | null; largeurPx: number | null; creuxDetectes?: number | null }>;
}

const filePath = () => process.env.REFERENCES_FILE || join(process.cwd(), 'data', 'references.json');
/** Ressemblance minimale pour annoncer une ébauche reconnue. */
export const REFERENCE_MIN_SCORE = Number(process.env.REFERENCE_MIN_SCORE ?? 70);
const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

class ReferenceStore {
  private pg: PgClient | null = null;
  private file: FileDb | null = null;
  private loading: Promise<void> | null = null;
  private model = { weights: [...REF_PRIOR], updates: 0 };
  /** Cache des références et échantillons (rechargé après chaque écriture). */
  private cache: { refs: RefInfo[]; samples: RefSample[] } | null = null;
  private saving = Promise.resolve();

  load(): Promise<void> {
    this.loading ??= (async () => {
      await learning.load();
      this.pg = learning.db();
      if (this.pg) {
        const { rows } = await this.pg.query("SELECT weights, updates FROM shadow_model WHERE name = 'reconnaissance'");
        if (rows[0]) this.model = sanitize(rows[0].weights as number[], Number(rows[0].updates));
      } else {
        try {
          this.file = JSON.parse(await fs.readFile(filePath(), 'utf8')) as FileDb;
          this.model = sanitize(this.file.model?.weights, this.file.model?.updates);
          this.file.references ??= {};
          this.file.samples ??= [];
        } catch {
          this.file = { model: this.model, references: {}, samples: [] };
        }
      }
      await this.seedCatalogue();
    })().catch((e: Error) => {
      console.warn(`[références] base indisponible (${e.message}) : références en mémoire.`);
      this.pg = null;
      this.file = { model: this.model, references: {}, samples: [] };
    });
    return this.loading;
  }

  /**
   * Import unique du catalogue d'ébauches (ebauches-catalogue.ts) : chaque référence entre dans references_cles avec
   * 0 creux (une ébauche n'a pas de creux ; une fiche existante garde son nombre de creux s'il est déjà connu), puis le
   * perceptron « taille » apprend autant d'exemples « ébauche sans creux » (pondération de cleservia). Marqueur :
   * ligne de ponderations avec la source du catalogue (Postgres) ou champ catalogues (fichier).
   */
  private async seedCatalogue() {
    const refs = CATALOGUE_EBAUCHES.map((l) => ({ key: refKey(l), libelle: l }));
    if (this.pg) {
      const done = await this.pg.query('SELECT 1 FROM ponderations WHERE source = $1 LIMIT 1', [CATALOGUE_SOURCE]);
      if (done.rows.length) return;
      await this.pg.query(
        `INSERT INTO references_cles (reference, libelle, creux, echantillons)
         SELECT r, l, 0, 0 FROM unnest($1::text[], $2::text[]) AS t(r, l)
         ON CONFLICT (reference) DO UPDATE SET creux = COALESCE(references_cles.creux, 0), updated_at = now()`,
        [refs.map((x) => x.key), refs.map((x) => x.libelle)],
      );
    } else {
      const f = this.file!;
      if (f.catalogues?.includes(CATALOGUE_SOURCE)) return;
      for (const { key, libelle } of refs) {
        const cur = f.references[key];
        f.references[key] = cur
          ? { ...cur, creux: cur.creux ?? 0 }
          : { reference: key, libelle, marque: null, longueurMm: null, largeurMm: null, creux: 0, echantillons: 0 };
      }
      f.catalogues = [...(f.catalogues ?? []), CATALOGUE_SOURCE];
      await fs.mkdir(dirname(filePath()), { recursive: true });
      await fs.writeFile(filePath(), JSON.stringify(f));
    }
    const k = await learning.learnBlanks(refs.length, CATALOGUE_SOURCE);
    this.cache = null;
    console.log(`[références] catalogue importé : ${refs.length} ébauches sans creux (perceptron « taille » : ${k.updates} mises à jour).`);
  }

  info() {
    return { updates: this.model.updates, poids: Object.fromEntries(REF_FEATURES.map((k, i) => [k, this.model.weights[i]])) };
  }

  private async data(): Promise<{ refs: RefInfo[]; samples: RefSample[] }> {
    await this.load();
    if (this.cache) return this.cache;
    if (this.pg) {
      const refs = await this.pg.query('SELECT reference, libelle, marque, longueur_mm, largeur_mm, creux, echantillons FROM references_cles ORDER BY libelle');
      const smp = await this.pg.query('SELECT reference, signature, ratio, profil, cle_type, longueur_mm, largeur_mm FROM reference_profils');
      this.cache = {
        refs: refs.rows.map((r) => ({
          reference: String(r.reference), libelle: String(r.libelle), marque: (r.marque as string) ?? null,
          longueurMm: num(r.longueur_mm), largeurMm: num(r.largeur_mm), creux: num(r.creux), echantillons: Number(r.echantillons) || 0,
        })),
        samples: smp.rows.map((r) => ({
          reference: String(r.reference), signature: (r.signature as BlankSignature) ?? null, ratio: num(r.ratio),
          profil: (r.profil as number[]) ?? null, cleType: (r.cle_type as KeyKind) ?? null, longueurMm: num(r.longueur_mm), largeurMm: num(r.largeur_mm), creux: null,
        })),
      };
    } else {
      const refs = Object.values(this.file!.references).map((r) => ({ ...r, creux: r.creux ?? null }));
      this.cache = { refs: refs.sort((a, b) => a.libelle.localeCompare(b.libelle)), samples: this.file!.samples.map((x) => ({ ...x })) };
    }
    // Le nombre de creux est celui de la fiche de la référence (identique pour toutes ses clés).
    const creuxOf = new Map(this.cache.refs.map((r) => [r.reference, r.creux]));
    for (const x of this.cache.samples) x.creux = creuxOf.get(x.reference) ?? null;
    return this.cache;
  }

  async list(): Promise<RefInfo[]> {
    return (await this.data()).refs;
  }

  /** Lecture de référence : texte saisi ou lu → référence connue la plus proche. */
  async read(texte: string) {
    const { refs } = await this.data();
    const r = readReference(texte, refs.map((x) => x.libelle));
    return r ? { ...r, fiche: refs.find((x) => x.reference === refKey(r.reference)) ?? null } : null;
  }

  /** Références les plus ressemblantes à la clé (les 5 premières). */
  async match(q: RefQuery, texte?: string | null): Promise<{ matches: RefMatch[]; recognized: RefMatch | null; minScore: number; modele: ReturnType<ReferenceStore['info']> }> {
    const { refs, samples } = await this.data();
    const matches = rankReferences(q, samples, refs, this.model.weights, texte).slice(0, 5);
    const top = matches[0] ?? null;
    return { matches, recognized: top && top.score >= REFERENCE_MIN_SCORE ? top : null, minScore: REFERENCE_MIN_SCORE, modele: this.info() };
  }

  /**
   * Enregistre la clé sous sa référence : la référence est créée ou mise à jour (marque et cotes saisies), l'échantillon
   * est ajouté, et le modèle apprend s'il ne l'avait pas classée en tête. Un texte proche d'une référence connue
   * (« ab 12 » pour « AB12 ») est rattaché à celle-ci.
   */
  async add(n: NewReference): Promise<{ reference: string; libelle: string; echantillons: number; effets: string[] }> {
    const { refs, samples } = await this.data();
    const effets: string[] = [];
    const lu = readReference(n.libelle, refs.map((r) => r.libelle));
    const libelle = lu ? lu.reference : n.libelle.trim();
    if (lu && !lu.exact) effets.push(`« ${n.libelle} » rattachée à la référence connue ${libelle}`);
    const key = refKey(libelle);
    const ratio = n.longueurPx && n.largeurPx && n.longueurPx > 0 ? Math.round((n.largeurPx / n.longueurPx) * 10000) / 10000 : null;
    const lMm = n.longueurMm ?? n.longueurMesureMm, wMm = n.largeurMm ?? n.largeurMesureMm;
    const sample: RefSample = { reference: key, signature: n.signature, ratio, profil: n.profil, cleType: n.cleType, longueurMm: lMm, largeurMm: wMm, creux: n.creux };
    const q: RefQuery = { signature: n.signature, ratio, profil: n.profil, cleType: n.cleType, longueurMm: lMm, largeurMm: wMm, creux: n.creuxDetectes };
    const next = learnWeights(q, samples, key, this.model.weights);
    if (next) {
      this.model = { weights: next, updates: this.model.updates + 1 };
      effets.push(`modèle de reconnaissance corrigé (poids ${REF_FEATURES.map((k, i) => `${k} ${next[i]}`).join(', ')})`);
    }
    let echantillons = 1;
    let saved = false;
    this.saving = this.saving.then(async () => {
      if (this.pg) {
        const { rows } = await this.pg.query(
          // Cotes et creux saisis : ils font foi ; cotes mesurées : seulement si la fiche n'en a pas.
          `INSERT INTO references_cles (reference, libelle, marque, longueur_mm, largeur_mm, creux, echantillons)
           VALUES ($1, $2, $3, COALESCE($4, $7), COALESCE($5, $8), $6, 1)
           ON CONFLICT (reference) DO UPDATE SET marque = COALESCE($3, references_cles.marque),
             longueur_mm = COALESCE($4, references_cles.longueur_mm, $7), largeur_mm = COALESCE($5, references_cles.largeur_mm, $8),
             creux = COALESCE($6, references_cles.creux), echantillons = references_cles.echantillons + 1, updated_at = now()
           RETURNING echantillons`,
          [key, libelle, n.marque, n.longueurMm, n.largeurMm, n.creux, n.longueurMesureMm, n.largeurMesureMm],
        );
        echantillons = Number(rows[0]?.echantillons) || 1;
        await this.pg.query(
          `INSERT INTO reference_profils (reference, photo_id, cle_type, longueur_px, largeur_px, ratio, longueur_mm, largeur_mm, creux_detectes, signature, profil)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [key, n.photoId, n.cleType, n.longueurPx, n.largeurPx, ratio, lMm, wMm, n.creuxDetectes, n.signature ? JSON.stringify(n.signature) : null, n.profil ? JSON.stringify(n.profil) : null],
        );
        if (next) {
          await this.pg.query('INSERT INTO ponderations (modele, poids, updates, source, photo_id) VALUES ($1, $2, $3, $4, $5)', ['reconnaissance', JSON.stringify(next), this.model.updates, 'reference', n.photoId]);
          await this.pg.query(
            `INSERT INTO shadow_model (name, weights, updates, updated_at) VALUES ('reconnaissance', $1, $2, now())
             ON CONFLICT (name) DO UPDATE SET weights = $1, updates = $2, updated_at = now()`,
            [JSON.stringify(next), this.model.updates],
          );
        }
      } else {
        const f = this.file!;
        const cur = f.references[key];
        f.references[key] = {
          reference: key, libelle: cur?.libelle ?? libelle, marque: n.marque ?? cur?.marque ?? null,
          longueurMm: n.longueurMm ?? cur?.longueurMm ?? n.longueurMesureMm, largeurMm: n.largeurMm ?? cur?.largeurMm ?? n.largeurMesureMm,
          creux: n.creux ?? cur?.creux ?? null, echantillons: (cur?.echantillons ?? 0) + 1,
        };
        echantillons = f.references[key].echantillons;
        f.samples.push({ ...sample, creux: null, photoId: n.photoId, createdAt: new Date().toISOString(), longueurPx: n.longueurPx, largeurPx: n.largeurPx, creuxDetectes: n.creuxDetectes });
        f.model = this.model;
        await fs.mkdir(dirname(filePath()), { recursive: true });
        await fs.writeFile(filePath(), JSON.stringify(f));
      }
      this.cache = null;
      saved = true;
    }).catch((e: Error) => {
      this.cache = null;
      effets.push(`référence non enregistrée : ${e.message}`);
      console.warn(`[références] non enregistrée : ${e.message}`);
    });
    await this.saving;
    if (saved) effets.unshift(`référence ${libelle} enregistrée (${echantillons} profil${echantillons > 1 ? 's' : ''})`);
    return { reference: key, libelle, echantillons, effets };
  }

  async remove(reference: string): Promise<boolean> {
    await this.load();
    const key = refKey(reference);
    let ok = false;
    this.saving = this.saving.then(async () => {
      if (this.pg) {
        await this.pg.query('DELETE FROM reference_profils WHERE reference = $1', [key]);
        const { rows } = await this.pg.query('DELETE FROM references_cles WHERE reference = $1 RETURNING reference', [key]);
        ok = rows.length > 0;
      } else if (this.file?.references[key]) {
        delete this.file.references[key];
        this.file.samples = this.file.samples.filter((s) => s.reference !== key);
        await fs.writeFile(filePath(), JSON.stringify(this.file));
        ok = true;
      }
      this.cache = null;
    }).catch((e: Error) => console.warn(`[références] suppression impossible : ${e.message}`));
    await this.saving;
    return ok;
  }
}

/** Poids enregistrés ; un critère ajouté depuis (ex. « creux ») part de son poids de départ, les autres sont gardés. */
function sanitize(w: unknown, updates: unknown) {
  const ok = Array.isArray(w) && w.length <= REF_PRIOR.length && w.every((x) => Number.isFinite(Number(x)));
  const base = ok ? [...(w as number[]).map(Number), ...REF_PRIOR.slice((w as number[]).length)] : [...REF_PRIOR];
  return { weights: base.map((x) => Math.max(0.1, Math.min(10, x))), updates: Number(updates) || 0 };
}

/** Base des références partagée par le serveur. */
export const references = new ReferenceStore();
