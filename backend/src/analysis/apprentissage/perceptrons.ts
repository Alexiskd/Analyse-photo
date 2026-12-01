/**
 * Banque de perceptrons des outils (base « cleservia ») : CHAQUE outil automatique de l'app est piloté par un ou deux
 * perceptrons (un neurone : poids + biais), appris en ligne à chaque questionnaire et à chaque avis.
 *
 * - « classe » : sortie sigmoïde (probabilité 0 → 1), apprentissage par entropie croisée (règle delta) ;
 * - « regression » : sortie linéaire bornée, apprentissage par moindres carrés (règle delta).
 *
 * Entrées : descripteur de la photo (netteté, reflets, zones sombres, format) et, après le repérage, descripteur de la
 * clé (longueur, largeur, surface, ombre, confiance de l'épaulement). Tant qu'un perceptron n'a pas été entraîné, il
 * rend sa valeur neutre (poids nuls) : l'outil garde son comportement actuel.
 *
 * Stockage : table « perceptrons » (poids courants, une ligne par perceptron) et historique immuable dans
 * « ponderations » (modele = « perceptron:outil/nom »). Sans Postgres : fichier JSON (PERCEPTRONS_FILE).
 */
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import type { PgClient } from './learning-store';
import { MARCHE_FEATURES } from '../mesure/cran';
import { BOUT_FEATURES } from '../mesure/pointe';
import { DOS_FEATURES } from '../mesure/axe-x';
import { ZOOM_FEATURES } from '../mesure/echelle-estimee';
import { CRAN_SOUS_OUTILS } from '../mesure/cran-sous-outils';
import { HORIZONTALE_SOUS_OUTILS } from '../mesure/horizontale';
import { REF_FEATURES } from '../references/reference-model';
import { CREUX_FEATURES, LAME_FEATURES } from '../mesure/creux-check';
import { TYPE_SIG_FEATURES } from '../mesure/type-cle';
import { DOUBLE_FEATURES } from '../mesure/double-profil';
import { OutilProfondeur, PROFONDEUR_OUTILS, SOUS_OUTILS } from '../mesure/sous-outils';
import { GEO_FEATURES } from '../mesure/geometrie-cle';

export type Role = 'classe' | 'regression';
export type Entree = 'photo' | 'cle' | 'type' | 'marche' | 'bout' | 'dos' | 'ref' | 'creux' | 'lame' | 'double' | 'zoom' | 'cran10' | 'horiz10' | 'geo' | `po-${OutilProfondeur}`;

export interface PerceptronDef {
  outil: string;
  nom: string;
  role: Role;
  entree: Entree;
  description: string;
  /** Bornes de la sortie (régression). */
  min?: number;
  max?: number;
  /** Taux d'apprentissage. */
  lr: number;
}

/** Descripteur de la photo (disponible dès l'envoi, avant le repérage). */
export const PHOTO_FEATURES = ['netteté (log)', 'reflets %', 'zones sombres %', 'format l/h'];
/** Descripteur de la clé (après le repérage) : descripteur photo + mesures de la clé. */
export const CLE_FEATURES = [...PHOTO_FEATURES, 'longueur / diagonale', 'largeur / longueur', 'surface clé %', 'ombre présente', 'confiance épaulement'];
/** Entrées du type de clé : descripteur clé + profil des creux. */
/** Lot 12 : entrées du type de clé = signature (creux validés, profondeurs, marches de l'outil « à cran »). */
export const TYPE_FEATURES = TYPE_SIG_FEATURES;

const PO_N = Object.fromEntries(PROFONDEUR_OUTILS.map((o) => [`po-${o}`, 10])) as Record<`po-${OutilProfondeur}`, number>;
const PO_LABELS = Object.fromEntries(PROFONDEUR_OUTILS.map((o) => [`po-${o}`, SOUS_OUTILS[o]])) as Record<`po-${OutilProfondeur}`, string[]>;
const N: Record<Entree, number> = { ...PO_N, photo: PHOTO_FEATURES.length, cle: CLE_FEATURES.length, type: TYPE_FEATURES.length, marche: MARCHE_FEATURES.length, bout: BOUT_FEATURES.length, dos: DOS_FEATURES.length, ref: REF_FEATURES.length, creux: CREUX_FEATURES.length, lame: LAME_FEATURES.length, double: DOUBLE_FEATURES.length, zoom: ZOOM_FEATURES.length, cran10: CRAN_SOUS_OUTILS.length, horiz10: HORIZONTALE_SOUS_OUTILS.length, geo: GEO_FEATURES.length };
const LABELS: Record<Entree, string[]> = { ...PO_LABELS, photo: PHOTO_FEATURES, cle: CLE_FEATURES, type: TYPE_FEATURES, marche: MARCHE_FEATURES, bout: BOUT_FEATURES, dos: DOS_FEATURES, ref: [...REF_FEATURES], creux: CREUX_FEATURES, lame: LAME_FEATURES, double: DOUBLE_FEATURES, zoom: ZOOM_FEATURES, cran10: CRAN_SOUS_OUTILS, horiz10: HORIZONTALE_SOUS_OUTILS, geo: GEO_FEATURES };

/** Un ou deux perceptrons par outil. */
export const OUTILS: PerceptronDef[] = [
  // Repérage de la clé (remplace le détourage, retiré) : seuil des contours et outil ombre / clé.
  { outil: 'reperage', nom: 'seuil', role: 'regression', entree: 'photo', min: -0.7, max: 0.7, lr: 0.3, description: 'Repérage : log du facteur appliqué au seuil des contours (> 0 : contours plus forts exigés, moins de fond pris ; < 0 : plus de contours, clé moins rognée).' },
  { outil: 'reperage', nom: 'fiabilite', role: 'classe', entree: 'photo', lr: 0.3, description: 'Probabilité que la clé soit bien repérée (ni fond pris, ni clé rognée).' },
  { outil: 'ombre', nom: 'sensibilite', role: 'regression', entree: 'photo', min: -0.08, max: 0.08, lr: 0.3, description: 'Outil ombre / clé : décalage de la borne haute d’assombrissement (> 0 : ombre plus claire retirée ; < 0 : moins d’ombre retirée, clé épargnée).' },
  { outil: 'butee', nom: 'decalage', role: 'regression', entree: 'cle', min: -0.15, max: 0.15, lr: 0.5, description: 'Décalage du cran de butée le long de la clé (fraction butée → pointe, + vers la pointe).' },
  { outil: 'butee', nom: 'fiabilite', role: 'classe', entree: 'cle', lr: 0.3, description: 'Probabilité que le cran de butée automatique soit juste (pondère la confiance).' },
  { outil: 'cran', nom: 'est-cran', role: 'classe', entree: 'marche', lr: 0.4, description: 'Outil « à cran » : probabilité qu’une marche du profil soit le cran de butée (et pas une dent).' },
  { outil: 'cran', nom: 'sous-outils', role: 'classe', entree: 'cran10', lr: 0.4, description: 'Probabilité qu’une marche soit le cran de butée d’après ses dix sous-outils (épaulement du bas, plateau de tête, fin de tête par la largeur, angle de la face, pied plat, rien de plus haut ensuite, dos droit, stabilité, accord avec la règle, netteté).' },
  { outil: 'reference', nom: 'correspondance', role: 'classe', entree: 'ref', lr: 0.4, description: 'Probabilité qu’une référence soit la bonne, d’après ses distances par critère (poids appris à chaque référence confirmée).' },
  { outil: 'reperes', nom: 'position', role: 'regression', entree: 'creux', min: -0.3, max: 0.3, lr: 0.4, description: 'Lot 11 : décalage du fond du repère le long de la clé (fraction de la largeur du creux, + vers la pointe).' },
  { outil: 'geometrie', nom: 'butee', role: 'classe', entree: 'geo', lr: 0.4, description: 'Repérage géométrique (formes-cle.json) : poids du cran de butée géométrique dans le mélange avec le tracé (probabilité que la géométrie ait raison).' },
  { outil: 'geometrie', nom: 'pointe', role: 'classe', entree: 'geo', lr: 0.4, description: 'Repérage géométrique : poids de la pointe géométrique dans le mélange avec le tracé.' },
  { outil: 'pointe', nom: 'fiabilite', role: 'classe', entree: 'bout', lr: 0.3, description: 'Probabilité que la pointe automatique soit juste.' },
  { outil: 'pointe', nom: 'decalage', role: 'regression', entree: 'bout', min: -0.05, max: 0.05, lr: 0.3, description: 'Décalage de la pointe le long de la clé (fraction de la longueur, + au-delà de la pointe).' },
  { outil: 'creux', nom: 'sensibilite', role: 'regression', entree: 'lame', min: -0.7, max: 0.7, lr: 0.4, description: 'Log du facteur de sensibilité des creux (> 0 : moins de creux, < 0 : plus de creux).' },
  { outil: 'creux', nom: 'fiabilite', role: 'classe', entree: 'creux', lr: 0.3, description: 'Lot 10 : probabilité qu’un creux trouvé soit un vrai creux de taille (jugé creux par creux).' },
  { outil: 'type', nom: 'taillee', role: 'classe', entree: 'type', lr: 0.3, description: 'Lot 12 : probabilité que la clé soit taillée, d’après la signature (creux validés, profondeurs, marches de l’outil à cran) ; décide après 5 questionnaires.' },
  { outil: 'double', nom: 'presence', role: 'classe', entree: 'double', lr: 0.4, description: 'Outil « double profil » : probabilité d’un second bord à dent (même détection qu’en haut, appliquée au bas de la lame) ; décide avec la règle dès 3 questionnaires.' },
  { outil: 'reperes', nom: 'accroche', role: 'classe', entree: 'cle', lr: 0.3, description: 'Probabilité que l’accrochage des repères au contour soit juste.' },
  { outil: 'orientation', nom: 'miroir', role: 'classe', entree: 'cle', lr: 0.3, description: 'Probabilité que la clé soit affichée en miroir (tête à droite) : l’affichage est inversé.' },
  { outil: 'orientation', nom: 'retournee', role: 'classe', entree: 'cle', lr: 0.3, description: 'Probabilité que la clé soit affichée retournée (dents en bas) : l’affichage est retourné.' },
  { outil: 'alignement', nom: 'correction', role: 'regression', entree: 'cle', min: -0.1, max: 0.1, lr: 0.4, description: 'Rotation ajoutée à l’alignement sur le dos de la lame (radians, + = sens horaire à l’écran).' },
  { outil: 'horizontale', nom: 'dos-fiable', role: 'classe', entree: 'horiz10', lr: 0.3, description: 'Outil « horizontale » : probabilité que la droite du dos soit la bonne référence pour mettre la lame à l’horizontale (sinon, clé à double profil : droites symétriques), d’après ses dix sous-outils.' },
  { outil: 'alignement', nom: 'fiabilite', role: 'classe', entree: 'cle', lr: 0.3, description: 'Probabilité que la clé soit bien horizontale, pointe à droite.' },
  { outil: 'axe', nom: 'decalage', role: 'regression', entree: 'dos', min: -0.25, max: 0.25, lr: 0.4, description: 'Décalage de l’axe X le long de Y (fraction de la largeur de la clé, + vers les dents).' },
  { outil: 'axe', nom: 'fiabilite', role: 'classe', entree: 'dos', lr: 0.3, description: 'Probabilité que l’axe X soit bien collé au bas de la tête.' },
  { outil: 'echelle', nom: 'correction', role: 'regression', entree: 'cle', min: -0.2, max: 0.2, lr: 0.4, description: 'Log du facteur appliqué à l’échelle mm/px posée par la référence (> 0 : mesures plus grandes).' },
  { outil: 'echelle', nom: 'fiabilite', role: 'classe', entree: 'cle', lr: 0.3, description: 'Probabilité que l’échelle en mm de la référence soit juste.' },
  { outil: 'echelle-estimee', nom: 'longueur', role: 'regression', entree: 'zoom', min: -0.3, max: 0.3, lr: 0.3, description: 'Échelle estimée : log du facteur appliqué à la longueur réelle butée → pointe attendue (moyenne pondérée des échelles saisies), d’après le zoom et le type de clé.' },
  { outil: 'echelle-estimee', nom: 'hauteur', role: 'regression', entree: 'zoom', min: -0.3, max: 0.3, lr: 0.3, description: 'Échelle estimée : log du facteur appliqué à la hauteur réelle côté plat → dent la plus haute attendue, d’après le zoom et le type de clé.' },
  // Calibrage de la profondeur réelle des creux : un perceptron par outil, nourri par ses 10 sous-outils.
  ...PROFONDEUR_OUTILS.map(
    (o): PerceptronDef => ({
      outil: 'profondeur',
      nom: o,
      role: 'regression',
      entree: `po-${o}`,
      min: -0.15,
      max: 0.15,
      lr: 0.3,
      description: `Correction de la profondeur réelle des creux due à l’outil « ${o} » (log du facteur), apprise des profondeurs réelles du questionnaire.`,
    }),
  ),
  { outil: 'photo', nom: 'nettete', role: 'classe', entree: 'photo', lr: 0.3, description: 'Probabilité que la photo soit nette (questionnaire « qualité »).' },
  { outil: 'photo', nom: 'eclairage', role: 'classe', entree: 'photo', lr: 0.3, description: 'Probabilité d’un éclairage correct (ni sombre, ni reflets).' },
];

export interface PerceptronState {
  poids: number[];
  biais: number;
  updates: number;
}

export interface Descripteurs {
  photo: number[];
  cle?: number[];
  type?: number[];
  /** Caractéristiques de la marche retenue comme cran de butée (outil « à cran »). */
  marche?: number[];
  /** Forme du bout de la clé (outil 5 : pointe). */
  bout?: number[];
  /** Droite du dos et bas de la tête (outil 6 : axe X). */
  dos?: number[];
  /** Distances par critère de la référence (outil 7), calculées à la volée. */
  ref?: number[];
  /** Lot 10 : moyenne des caractéristiques des creux, liste [caractéristiques…, score] par creux, forme de lame. */
  creux?: number[];
  creuxListe?: number[][];
  lame?: number[];
  /** Outil « double profil » : caractéristiques du bas de la lame. */
  double?: number[];
  /** Échelle estimée : type de clé et zoom (taille de la clé dans la photo). */
  zoom?: number[];
  /** Repérage géométrique comparé au tracé (geometrie-cle.ts, GEO_FEATURES). */
  geo?: number[];
  /** Notes des dix sous-outils du cran de butée pour la marche retenue. */
  cran10?: number[];
  /** Dix sous-outils de l'horizontale (six directions, quatre notes des bords) et droite retenue. */
  horiz10?: number[];
  horizSource?: 'dos' | 'consensus';
  /** Calibrage de la profondeur : mesures des 11 outils « photo » et, par creux, outils 10 / 11 + profondeur mesurée. */
  po?: { photo: Record<string, number[]>; creux: Array<{ creux: number[]; reperes: number[]; mesureMm: number | null }> };
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/**
 * Modèle « étendu » d'un perceptron : en plus de ses n entrées, leurs carrés et leurs produits deux à deux
 * (n + n(n + 1) / 2 poids). Il peut apprendre qu'une entrée ne compte que lorsqu'une autre est forte, ce qu'un
 * perceptron simple ne peut pas. Adopté seulement quand le réentraînement montre qu'il calibre mieux (reentrainement.ts).
 */
export const tailleEtendue = (n: number) => n + (n * (n + 1)) / 2;
/** Noms des entrées d'un modèle étendu, dans l'ordre de `etendre` : entrées, puis carrés et produits deux à deux. */
export function etiquettesEtendues(labels: string[]): string[] {
  const out = [...labels];
  for (let i = 0; i < labels.length; i++) for (let j = i; j < labels.length; j++) out.push(i === j ? `${labels[i]}²` : `${labels[i]} × ${labels[j]}`);
  return out;
}
export function etendre(x: number[], n: number): number[] {
  const v = Array.from({ length: n }, (_, i) => (Number.isFinite(x[i]) ? x[i] : 0));
  const out = [...v];
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) out.push(v[i] * v[j]);
  return out;
}
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const key = (d: Pick<PerceptronDef, 'outil' | 'nom'>) => `${d.outil}/${d.nom}`;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS perceptrons (
  outil text NOT NULL,
  nom text NOT NULL,
  role text NOT NULL,
  entrees jsonb NOT NULL,
  poids jsonb NOT NULL,
  biais real NOT NULL DEFAULT 0,
  updates integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (outil, nom)
);
ALTER TABLE photos ADD COLUMN IF NOT EXISTS descripteurs jsonb;`;

export class PerceptronBank {
  private state = new Map<string, PerceptronState>();
  private descr = new Map<string, Descripteurs>();
  private pg: PgClient | null = null;
  private loaded = false;
  private saving = Promise.resolve();

  constructor() {
    for (const d of OUTILS) this.state.set(key(d), { poids: new Array(N[d.entree]).fill(0), biais: 0, updates: 0 });
  }

  /** Chargement des poids (Postgres de cleservia, sinon fichier). Une base absente ne bloque jamais les outils. */
  async load(pg: PgClient | null) {
    if (this.loaded) return;
    this.loaded = true;
    this.pg = pg;
    try {
      if (pg) {
        await pg.query(SCHEMA);
        const { rows } = await pg.query('SELECT outil, nom, poids, biais, updates FROM perceptrons');
        for (const r of rows) this.restore(`${r.outil}/${r.nom}`, { poids: r.poids as number[], biais: Number(r.biais), updates: Number(r.updates) });
      } else {
        const saved = JSON.parse(await fs.readFile(filePath(), 'utf8')) as Record<string, PerceptronState>;
        for (const [k, s] of Object.entries(saved)) this.restore(k, s);
      }
    } catch (e) {
      if (pg) console.warn(`[perceptrons] chargement impossible : ${(e as Error).message}`);
    }
  }

  private restore(k: string, s: PerceptronState) {
    const cur = this.state.get(k);
    const d = OUTILS.find((x) => key(x) === k);
    if (!cur || !d || !Array.isArray(s.poids)) return;
    // Taille gardée : simple (n poids) ou étendue (n + carrés et produits) si la sauvegarde est un modèle étendu.
    const n = N[d.entree];
    const len = s.poids.length === tailleEtendue(n) ? tailleEtendue(n) : n;
    const poids = Array.from({ length: len }, (_, i) => (Number.isFinite(Number(s.poids[i])) ? Number(s.poids[i]) : 0));
    this.state.set(k, { poids, biais: Number.isFinite(s.biais) ? s.biais : 0, updates: Number.isFinite(s.updates) ? s.updates : 0 });
  }

  def(outil: string, nom: string): PerceptronDef {
    const d = OUTILS.find((x) => x.outil === outil && x.nom === nom);
    if (!d) throw new Error(`perceptron inconnu : ${outil}/${nom}`);
    return d;
  }

  /** Entrées vues par le perceptron : telles quelles (modèle simple) ou avec carrés et produits (modèle étendu). */
  private entrees(d: PerceptronDef, x: number[]): number[] {
    const n = N[d.entree];
    return this.state.get(key(d))!.poids.length > n ? etendre(x, n) : x;
  }

  /** Activation brute (w·x + b) ; entrée de la mauvaise taille → complétée de zéros. */
  private z(d: PerceptronDef, x: number[]) {
    const s = this.state.get(key(d))!;
    const xs = this.entrees(d, x);
    return s.poids.reduce((acc, w, i) => acc + w * (Number.isFinite(xs[i]) ? xs[i] : 0), s.biais);
  }

  /** Taille du modèle d'un perceptron. */
  taille(outil: string, nom: string): 'simple' | 'etendu' {
    const d = this.def(outil, nom);
    return this.state.get(key(d))!.poids.length > N[d.entree] ? 'etendu' : 'simple';
  }

  /** Nombre d'entrées d'un perceptron (modèle simple). */
  nombreEntrees(outil: string, nom: string): number {
    return N[this.def(outil, nom).entree];
  }

  /** Poids et biais courants (copie). */
  etat(outil: string, nom: string): PerceptronState {
    const s = this.state.get(key(this.def(outil, nom)))!;
    return { poids: [...s.poids], biais: s.biais, updates: s.updates };
  }

  /**
   * Remplace les poids d'un perceptron par ceux d'un réentraînement (taille simple ou étendue) ; l'ancien état reste
   * dans l'historique des pondérations. `appris` : nombre d'exemples du réentraînement, quand il doit compter comme
   * autant d'apprentissages (perceptron qui ne s'applique qu'après quelques apprentissages).
   */
  remplacer(outil: string, nom: string, poids: number[], biais: number, source = 'reentrainement', appris = 0) {
    const d = this.def(outil, nom);
    const n = N[d.entree];
    if (poids.length !== n && poids.length !== tailleEtendue(n)) throw new Error(`taille de modèle inattendue pour ${key(d)} : ${poids.length}`);
    const cur = this.state.get(key(d))!;
    const s: PerceptronState = { poids: poids.map((w) => (Number.isFinite(w) ? r4(w) : 0)), biais: Number.isFinite(biais) ? r4(biais) : 0, updates: Math.max(cur.updates + 1, Math.round(appris) || 0) };
    this.state.set(key(d), s);
    this.persist(d, s, source, null);
  }

  /** Sortie du perceptron : probabilité (classe) ou valeur bornée (régression). */
  predict(outil: string, nom: string, x: number[]): number {
    const d = this.def(outil, nom);
    const z = this.z(d, x);
    return d.role === 'classe' ? sigmoid(z) : Math.max(d.min ?? -Infinity, Math.min(d.max ?? Infinity, z));
  }

  /** Nombre d'apprentissages d'un perceptron (0 = jamais entraîné, sortie neutre). */
  updates(outil: string, nom: string): number {
    return this.state.get(`${outil}/${nom}`)?.updates ?? 0;
  }

  /** Un pas de la règle delta vers la cible (0/1 pour une classe, valeur pour une régression). */
  train(outil: string, nom: string, x: number[], target: number, source = 'questionnaire', photoId: string | null = null): string {
    const d = this.def(outil, nom);
    const s = this.state.get(key(d))!;
    const before = this.predict(outil, nom, x);
    // Classe : cible 0 → 1 (les réponses nuancées, ex. « légèrement floue », donnent une cible intermédiaire).
    const t = d.role === 'regression' ? Math.max(d.min ?? -Infinity, Math.min(d.max ?? Infinity, target)) : Math.max(0, Math.min(1, target));
    const err = t - before;
    const xe = this.entrees(d, x);
    const xs = s.poids.map((_, i) => (Number.isFinite(xe[i]) ? xe[i] : 0));
    const norm = 1 + xs.reduce((a, v) => a + v * v, 0);
    // Pas normalisé (NLMS) : stable quelle que soit l'échelle des entrées.
    const step = (d.lr * err) / norm;
    s.poids = s.poids.map((w, i) => r4(w + step * xs[i]));
    s.biais = r4(s.biais + step);
    s.updates++;
    this.persist(d, s, source, photoId);
    const after = this.predict(outil, nom, x);
    return `perceptron ${key(d)} : ${before.toFixed(3)} → ${after.toFixed(3)} (cible ${t.toFixed(3)})`;
  }

  /** Descripteurs d'une photo (mémoire, puis cleservia). */
  async descripteurs(id: string): Promise<Descripteurs | null> {
    const m = this.descr.get(id);
    // En mémoire et complet (scan fait depuis le démarrage, ou déjà relu de la base).
    if (m && !this.partiels.has(id)) return m;
    if (!this.pg) return m ?? null;
    try {
      // Écritures en attente d'abord : la base contient alors tout ce qui est connu de ce scan.
      await this.saving;
      const { rows } = await this.pg.query('SELECT descripteurs FROM photos WHERE id = $1', [id]);
      const d = rows[0]?.descripteurs as Descripteurs | undefined;
      if (d?.photo) {
        this.descr.set(id, d);
        this.partiels.delete(id);
        return d;
      }
      return m ?? d ?? null;
    } catch {
      return m ?? null;
    }
  }

  /**
   * Scans dont la mémoire ne connaît peut-être qu'une partie des descripteurs (scan relu après un redémarrage, dont
   * seules certaines étapes ont été refaites) → parties reçues depuis le démarrage. Le reste est en base et ne doit
   * pas être écrasé.
   */
  private partiels = new Map<string, Partial<Descripteurs>>();

  /** Mémorise (et enregistre dans cleservia) une partie des descripteurs d'une photo. */
  /** Scan supprimé : ses descripteurs en mémoire sont oubliés. */
  oublier(id: string) {
    this.descr.delete(id);
    this.partiels.delete(id);
  }

  remember(id: string, part: Partial<Descripteurs>) {
    const connu = this.descr.get(id);
    const pg = this.pg;
    const vide = { photo: new Array(N.photo).fill(0) };
    // Premier passage depuis le démarrage : ce qui est en base pour ce scan n'est pas en mémoire.
    if (!connu && pg) this.partiels.set(id, {});
    const recu = this.partiels.get(id);
    if (recu) Object.assign(recu, part);
    const next = { ...(connu ?? vide), ...part };
    this.descr.set(id, next);
    if (this.descr.size > 500) {
      const vieux = this.descr.keys().next().value as string;
      this.descr.delete(vieux);
      this.partiels.delete(vieux);
    }
    if (!pg) return;
    // Scan partiel : fusion en base (seules les parties reçues depuis le démarrage sont remplacées). Un scan relu après
    // un redémarrage garde ainsi les descripteurs de son premier passage, qui servent à l'apprentissage.
    const [sql, params] = recu
      ? [`UPDATE photos SET descripteurs = $3::jsonb || COALESCE(descripteurs, '{}'::jsonb) || $2::jsonb WHERE id = $1`, [id, JSON.stringify(recu), JSON.stringify(vide)]]
      : ['UPDATE photos SET descripteurs = $2::jsonb WHERE id = $1', [id, JSON.stringify(next)]];
    this.saving = this.saving
      .then(() => pg.query(sql, params))
      .then(() => undefined)
      .catch(() => undefined);
  }

  /** Tableau de la banque : chaque outil, ses perceptrons, leurs poids et (si une photo est donnée) leur sortie. */
  list(d?: Descripteurs | null) {
    return OUTILS.map((p) => {
      const s = this.state.get(key(p))!;
      const po = p.entree.startsWith('po-') ? p.entree.slice(3) : null;
      const x = po ? (po === 'creux' || po === 'reperes' ? d?.po?.creux[0]?.[po] : d?.po?.photo[po]) : (d?.[p.entree as Exclude<Entree, `po-${string}`>] as number[] | undefined);
      return {
        outil: p.outil,
        nom: p.nom,
        role: p.role,
        description: p.description,
        entrees: s.poids.length > N[p.entree] ? etiquettesEtendues(LABELS[p.entree]) : LABELS[p.entree],
        poids: s.poids,
        biais: s.biais,
        updates: s.updates,
        // Taille du modèle : simple (un poids par entrée) ou étendu (carrés et produits des entrées en plus).
        taille: s.poids.length > N[p.entree] ? ('etendu' as const) : ('simple' as const),
        sortie: x ? r4(this.predict(p.outil, p.nom, x)) : null,
      };
    });
  }

  private persist(d: PerceptronDef, s: PerceptronState, source: string, photoId: string | null) {
    const pg = this.pg;
    const snap = { poids: [...s.poids], biais: s.biais, updates: s.updates };
    this.saving = this.saving
      .then(async () => {
        if (pg) {
          await pg.query(
            `INSERT INTO perceptrons (outil, nom, role, entrees, poids, biais, updates, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now())
             ON CONFLICT (outil, nom) DO UPDATE SET poids = $5, biais = $6, updates = $7, updated_at = now()`,
            [d.outil, d.nom, d.role, JSON.stringify(d.entree), JSON.stringify(snap.poids), snap.biais, snap.updates],
          );
          await pg.query('INSERT INTO ponderations (modele, poids, updates, source, photo_id) VALUES ($1, $2, $3, $4, $5)', [
            `perceptron:${key(d)}`,
            JSON.stringify([...snap.poids, snap.biais]),
            snap.updates,
            source,
            photoId,
          ]);
        } else {
          const all: Record<string, PerceptronState> = {};
          for (const [k, v] of this.state) all[k] = v;
          await fs.mkdir(dirname(filePath()), { recursive: true });
          await fs.writeFile(filePath(), JSON.stringify(all));
        }
      })
      .catch((e: Error) => console.warn(`[perceptrons] poids non enregistrés : ${e.message}`));
  }

  /** Sauvegarde des réglages : poids, biais et nombre d'apprentissages de chaque perceptron entraîné. */
  exportState(): Record<string, PerceptronState> {
    const out: Record<string, PerceptronState> = {};
    for (const [k, s] of this.state) if (s.updates > 0) out[k] = { poids: [...s.poids], biais: s.biais, updates: s.updates };
    return out;
  }

  /** Restauration d'une sauvegarde : seuls les perceptrons moins entraînés que la sauvegarde sont remplacés. */
  importState(saved: Record<string, PerceptronState>, source = 'restauration'): number {
    let n = 0;
    for (const [k, s] of Object.entries(saved ?? {})) {
      const cur = this.state.get(k);
      const d = OUTILS.find((x) => key(x) === k);
      if (!cur || !d || !Array.isArray(s?.poids) || !(Number(s.updates) > cur.updates)) continue;
      this.restore(k, s);
      this.persist(d, this.state.get(k)!, source, null);
      n++;
    }
    return n;
  }

  /** Remise à zéro d'un perceptron (l'outil qu'il corrige a changé : ses anciennes corrections ne valent plus). */
  reset(outil: string, nom: string, source = 'recalibrage') {
    const d = this.def(outil, nom);
    const s: PerceptronState = { poids: new Array(N[d.entree]).fill(0), biais: 0, updates: 0 };
    this.state.set(key(d), s);
    this.persist(d, s, source, null);
  }

  /** Attend la fin des écritures (tests). */
  flush() {
    return this.saving;
  }
}

/** Descripteur photo : netteté (variance du laplacien, log), reflets et zones sombres (%), format. */
export function photoDescriptor(stats: { sharp: number; glare: number; dark: number }, width: number, height: number): number[] {
  return [
    r4(Math.log10(1 + Math.max(0, stats.sharp)) / 4),
    r4(Math.max(0, stats.glare) / 100),
    r4(Math.max(0, stats.dark) / 100),
    r4(height > 0 ? Math.min(4, width / height) / 4 : 0),
  ];
}

/** Descripteur clé : descripteur photo + longueur, largeur, surface de la clé, ombre et confiance de l'épaulement. */
export function cleDescriptor(
  photo: number[],
  k: { lengthPx: number; widthPx: number; areaPx: number; imgW: number; imgH: number; shadow: boolean; confidence: number },
): number[] {
  const diag = Math.hypot(k.imgW, k.imgH) || 1;
  return [
    ...photo,
    r4(k.lengthPx / diag),
    r4(k.lengthPx > 0 ? Math.min(1, k.widthPx / k.lengthPx) : 0),
    r4(k.imgW * k.imgH > 0 ? Math.min(1, k.areaPx / (k.imgW * k.imgH)) : 0),
    k.shadow ? 1 : 0,
    r4(Math.max(0, Math.min(1, k.confidence))),
  ];
}

/** Entrées du type de clé : descripteur clé + profil des creux (nombre, profondeurs relatives, surface retirée). */
export function typeDescriptor(cle: number[], k: { creux: number; depthMax: number; depthStd: number; nominal: number; removedPercent: number }): number[] {
  const nom = k.nominal > 0 ? k.nominal : 1;
  return [...cle, r4(k.creux / 10), r4(k.depthMax / nom), r4(k.depthStd / nom), r4(k.removedPercent / 100)];
}

const filePath = () => process.env.PERCEPTRONS_FILE || join(process.cwd(), 'data', 'perceptrons.json');

/** Banque partagée par tout le serveur. */
export const perceptrons = new PerceptronBank();
