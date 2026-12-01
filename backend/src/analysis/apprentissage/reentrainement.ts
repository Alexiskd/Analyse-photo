/**
 * Réentraînement du modèle sur les scans corrigés par leur formulaire.
 *
 * En service, chaque questionnaire ne donne qu'un petit pas à chaque perceptron : le premier scan pèse peu, le dernier
 * beaucoup, et un scan corrigé deux fois compte deux fois. Le réentraînement reprend TOUS les scans corrigés (réponses
 * fusionnées, la plus récente à chaque question) avec les descripteurs enregistrés à leur scan, et recalcule d'un coup
 * les perceptrons de reconnaissance — ceux dont la bonne réponse est connue (oui / non) : repérage fiable,
 * butée, pointe et axe fiables, cran ou dent, creux vrai ou faux, type de clé, double profil, orientation, netteté…
 *
 * Pour chacun :
 * 1. erreur du modèle en service sur ces scans (perte logarithmique) ;
 * 2. modèle SIMPLE réentraîné (régression logistique), jugé en validation croisée — sur des scans qu'il n'a pas vus ;
 * 3. modèle ÉTENDU (entrées + carrés + produits deux à deux), jugé de même, dès 40 exemples ;
 * 4. le modèle en service n'est remplacé que si le réentraîné fait mieux d'au moins 2 % ; la taille n'augmente que si
 *    l'étendu fait nettement mieux que le simple (5 % et 0,02 de perte au moins). Sinon rien ne change.
 * Un perceptron qui fait pire que la moyenne des réponses (aucune entrée ne distingue les cas) revient à cette moyenne.
 * Les perceptrons de réglage dont la bonne valeur est connue (échelle estimée : cote réelle saisie) sont réentraînés de
 * même, en régression. Ceux appris pas à pas (« un peu plus », « un peu moins ») ne le sont pas : leur cible n'est pas
 * une valeur connue. Calcul découpé (pauses) pour que le serveur continue de répondre. Partie pure, testable sans base.
 */
import type { ScanForm } from './learning-store';
import { Descripteurs, etendre, tailleEtendue } from './perceptrons';

export interface Echantillon {
  outil: string;
  nom: string;
  x: number[];
  /** Cible entre 0 et 1. */
  y: number;
}

/**
 * Exemples « oui / non » tirés d'un scan : descripteurs enregistrés au scan + réponses du formulaire. Mêmes cibles que
 * l'apprentissage en service (learning-store) pour tous les perceptrons de reconnaissance.
 */
export function echantillonsClasse(d: Descripteurs, r: ScanForm): Echantillon[] {
  const out: Echantillon[] = [];
  const t = (outil: string, nom: string, x: number[] | undefined, y: number) => {
    if (x?.length) out.push({ outil, nom, x, y });
  };
  const { photo, cle } = d;
  // Repérage de la clé (remplace le détourage, retiré).
  if (r.reperage) t('reperage', 'fiabilite', photo, r.reperage === 'ok' ? 1 : 0);
  if (r.butee) {
    t('butee', 'fiabilite', cle, r.butee === 'ok' ? 1 : 0);
    t('cran', 'est-cran', d.marche, r.butee === 'ok' ? 1 : 0);
    t('cran', 'sous-outils', d.cran10, r.butee === 'ok' ? 1 : 0);
  }
  if (r.pointe) t('pointe', 'fiabilite', d.bout, r.pointe === 'ok' ? 1 : 0);
  // Mélange géométrie / tracé : la géométrie avait raison si elle était du côté où l'utilisateur a corrigé.
  const g = d.geo;
  if (g?.length === 8) {
    if (r.butee === 'trop-tete' || r.butee === 'trop-pointe') t('geometrie', 'butee', g, (r.butee === 'trop-tete' ? g[6] > 0 : g[6] < 0) ? 1 : 0);
    if (r.pointe === 'courte' || r.pointe === 'longue') t('geometrie', 'pointe', g, (r.pointe === 'courte' ? g[7] > 0 : g[7] < 0) ? 1 : 0);
  }
  // Chaque creux trouvé : trop de creux → les (détectés − réels) plus faibles scores sont faux, les autres vrais.
  const real = r.creuxReel;
  const liste = d.creuxListe ?? [];
  if (liste.length && (typeof real === 'number' || r.reperes)) {
    const order = liste.map((v, i) => ({ i, score: v[v.length - 1] })).sort((a, b) => a.score - b.score);
    const extra = typeof real === 'number' ? Math.max(0, liste.length - real) : r.reperes === 'faux' || r.reperes === 'trop' ? 1 : 0;
    const wrong = new Set(order.slice(0, extra).map((o) => o.i));
    liste.forEach((v, i) => t('creux', 'fiabilite', v.slice(0, -1), wrong.has(i) ? 0 : 1));
  }
  if (r.reperes) t('reperes', 'accroche', cle, r.reperes === 'faux' || r.positionCreux === 'vers-tete' || r.positionCreux === 'vers-pointe' ? 0 : 1);
  if (r.cleTypeReel === 'taillee' || r.cleTypeReel === 'ebauche') t('type', 'taillee', d.type, r.cleTypeReel === 'taillee' ? 1 : 0);
  if (r.doubleProfil) t('double', 'presence', d.double, r.doubleProfil === 'oui' ? 1 : 0);
  if (r.orientation) {
    const tilt = r.orientation === 'pointe-haute' || r.orientation === 'pointe-basse';
    t('alignement', 'fiabilite', cle, tilt ? 0 : 1);
    if (r.orientation === 'ok' || tilt) t('horizontale', 'dos-fiable', d.horiz10, (r.orientation === 'ok') === (d.horizSource !== 'consensus') ? 1 : 0);
    t('orientation', 'miroir', cle, !!r.miroirApplique !== (r.orientation === 'miroir') ? 1 : 0);
    t('orientation', 'retournee', cle, !!r.retourneeApplique !== (r.orientation === 'retournee') ? 1 : 0);
  }
  if (r.axe) t('axe', 'fiabilite', d.dos, r.axe === 'ok' ? 1 : 0);
  if (r.echelle) t('echelle', 'fiabilite', cle, r.echelle === 'ok' ? 1 : 0);
  if (r.nettete) t('photo', 'nettete', photo, r.nettete === 'nette' ? 1 : r.nettete === 'legere' ? 0.4 : 0);
  if (r.eclairage) t('photo', 'eclairage', photo, r.eclairage === 'bon' ? 1 : 0);
  if (r.qualite && !r.nettete && !r.eclairage) {
    t('photo', 'nettete', photo, r.qualite === 'floue' ? 0 : 1);
    t('photo', 'eclairage', photo, r.qualite === 'sombre' || r.qualite === 'reflets' ? 0 : 1);
  }
  return out;
}

export interface Modele {
  poids: number[];
  biais: number;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
const sortie = (m: Modele, x: number[]) => sigmoid(m.poids.reduce((s, w, i) => s + w * (x[i] ?? 0), m.biais));
const clean = (x: number[], n: number) => Array.from({ length: n }, (_, i) => (Number.isFinite(x[i]) ? x[i] : 0));

/** Perte logarithmique moyenne d'un modèle sur des exemples (0 = parfait ; 0,693 = pile ou face). */
export function perte(X: number[][], y: number[], m: Modele): number {
  if (!X.length) return 0;
  let s = 0;
  X.forEach((x, i) => {
    const p = Math.min(1 - 1e-6, Math.max(1e-6, sortie(m, x)));
    s -= y[i] * Math.log(p) + (1 - y[i]) * Math.log(1 - p);
  });
  return s / X.length;
}

/** Entrées centrées et réduites, rangées à plat (calcul rapide) ; une entrée constante ne compte pas. */
interface Lot {
  Z: Float64Array;
  y: Float64Array;
  m: number;
  n: number;
  moy: Float64Array;
  ect: Float64Array;
}

function lot(X: number[][], y: number[]): Lot {
  const m = X.length, n = X[0]?.length ?? 0;
  const moy = new Float64Array(n), ect = new Float64Array(n), Z = new Float64Array(m * n);
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let i = 0; i < m; i++) s += X[i][j];
    moy[j] = m ? s / m : 0;
    let v = 0;
    for (let i = 0; i < m; i++) v += (X[i][j] - moy[j]) ** 2;
    ect[j] = m ? Math.sqrt(v / m) : 0;
    if (ect[j] > 1e-9) for (let i = 0; i < m; i++) Z[i * n + j] = (X[i][j] - moy[j]) / ect[j];
  }
  return { Z, y: Float64Array.from(y), m, n, moy, ect };
}

/**
 * Descente de gradient sur les lignes `rows` d'un lot (logistique ou linéaire), arrêtée dès que le gradient est
 * négligeable. Rend les poids dans l'espace centré-réduit.
 */
function descente(L: Lot, rows: Int32Array, l2: number, logistique: boolean, epoques: number): { w: Float64Array; b: number } {
  const { Z, y, n } = L, k = rows.length;
  const w = new Float64Array(n), g = new Float64Array(n);
  let b = 0;
  if (!k) return { w, b };
  // Pas sûr : la courbure est bornée par le nombre d'entrées (÷ 4 en logistique).
  const pas = logistique ? Math.min(1, 4 / (1 + n)) : 1 / (1 + n);
  for (let e = 0; e < epoques; e++) {
    g.fill(0);
    let gb = 0;
    for (let r = 0; r < k; r++) {
      const o = rows[r] * n;
      let z = b;
      for (let j = 0; j < n; j++) z += w[j] * Z[o + j];
      const err = (logistique ? 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z)))) : z) - y[rows[r]];
      for (let j = 0; j < n; j++) g[j] += err * Z[o + j];
      gb += err;
    }
    let max = Math.abs(gb / k);
    for (let j = 0; j < n; j++) {
      const d = g[j] / k + l2 * w[j];
      w[j] -= pas * d;
      if (Math.abs(d) > max) max = Math.abs(d);
    }
    b -= pas * (gb / k);
    if (max < 2e-4) break;
  }
  return { w, b };
}

/** Erreur moyenne sur les lignes `rows` : perte logarithmique (logistique) ou carré de l'écart (linéaire). */
function erreur(L: Lot, rows: Int32Array, w: Float64Array, b: number, logistique: boolean): number {
  const { Z, y, n } = L;
  let s = 0;
  for (let r = 0; r < rows.length; r++) {
    const o = rows[r] * n;
    let z = b;
    for (let j = 0; j < n; j++) z += w[j] * Z[o + j];
    if (logistique) {
      const p = Math.min(1 - 1e-6, Math.max(1e-6, 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))))));
      s -= y[rows[r]] * Math.log(p) + (1 - y[rows[r]]) * Math.log(1 - p);
    } else s += (z - y[rows[r]]) ** 2;
  }
  return rows.length ? s / rows.length : 0;
}

/** Poids ramenés aux entrées d'origine. */
function modeleDe(L: Lot, w: Float64Array, b: number): Modele {
  const poids = Array.from(w, (v, j) => (L.ect[j] > 1e-9 ? v / L.ect[j] : 0));
  return { poids, biais: b - poids.reduce((s, v, j) => s + v * L.moy[j], 0) };
}

const toutes = (m: number) => Int32Array.from({ length: m }, (_, i) => i);

/**
 * Régression logistique sur le lot complet. Les entrées sont centrées et réduites le temps du calcul (toutes pèsent
 * pareil, la descente converge vite), puis les poids sont ramenés aux entrées d'origine ; une légère pénalité sur les
 * poids évite de coller à quelques exemples. Déterministe.
 */
export function entrainer(X: number[][], y: number[], o: { epoques?: number; l2?: number; lineaire?: boolean } = {}): Modele {
  const L = lot(X, y);
  if (!L.m) return { poids: new Array(L.n).fill(0), biais: 0 };
  const { w, b } = descente(L, toutes(L.m), o.l2 ?? 0.01, !o.lineaire, o.epoques ?? 600);
  return modeleDe(L, w, b);
}

/** Pénalités essayées : la meilleure en validation croisée est gardée (modèle simple et modèle étendu jugés à armes égales). */
const PENALITES = [0.03, 0.003, 0.0003];
const PENALITES_LINEAIRE = [1, 0.1, 0.01];

/** Pause rendue entre deux calculs : le serveur continue de répondre pendant une réadaptation. */
export type Pause = () => Promise<void>;

/**
 * Erreur en validation croisée (k parts : un exemple sur k mis de côté à tour de rôle, le modèle ne l'a jamais vu), pour
 * la meilleure pénalité. Rend l'erreur, la pénalité retenue, et l'erreur du « taux de base » (aucune entrée : la
 * moyenne des réponses), qui sert de plancher — un modèle qui fait pire que lui n'apprend rien.
 */
export async function validationCroisee(X: number[][], y: number[], o: { k?: number; lineaire?: boolean; pause?: Pause } = {}): Promise<{ perte: number; l2: number; base: number }> {
  const L = lot(X, y);
  const logistique = !o.lineaire;
  const parts = Math.max(2, Math.min(o.k ?? 5, L.m));
  const dedans = (p: number) => Int32Array.from(toutes(L.m).filter((i) => i % parts !== p));
  const dehors = (p: number) => Int32Array.from(toutes(L.m).filter((i) => i % parts === p));
  const zero = new Float64Array(L.n);
  let base = 0;
  for (let p = 0; p < parts; p++) {
    const tr = dedans(p), te = dehors(p);
    let moy = 0;
    for (const i of tr) moy += L.y[i];
    moy = tr.length ? moy / tr.length : 0.5;
    const b = logistique ? Math.log(Math.min(0.98, Math.max(0.02, moy)) / (1 - Math.min(0.98, Math.max(0.02, moy)))) : moy;
    base += erreur(L, te, zero, b, logistique) * te.length;
  }
  let best = { perte: Infinity, l2: 0 };
  for (const l2 of logistique ? PENALITES : PENALITES_LINEAIRE) {
    let s = 0;
    for (let p = 0; p < parts; p++) {
      const { w, b } = descente(L, dedans(p), l2, logistique, 300);
      const te = dehors(p);
      s += erreur(L, te, w, b, logistique) * te.length;
      await o.pause?.();
    }
    if (s / L.m < best.perte) best = { perte: s / L.m, l2 };
  }
  return { ...best, base: base / L.m };
}

/** Modèle « taux de base » : aucun poids, le biais donne la moyenne des réponses. */
function tauxDeBase(y: number[], n: number, logistique: boolean): Modele {
  const moy = y.reduce((a, b) => a + b, 0) / Math.max(1, y.length);
  const p = Math.min(0.98, Math.max(0.02, moy));
  return { poids: new Array(n).fill(0), biais: logistique ? Math.log(p / (1 - p)) : moy };
}

/** Exemples minimum pour réentraîner un perceptron, et pour essayer le modèle étendu. */
export const MIN_EXEMPLES = 8;
export const MIN_EXEMPLES_ETENDU = 40;

export interface Verdict {
  /** garde : modèle en service gardé ; simple / etendu : remplacé par le modèle réentraîné de cette taille. */
  decision: 'garde' | 'simple' | 'etendu';
  exemples: number;
  /** Erreur du modèle en service, du simple et de l'étendu (validation croisée) ; null : non essayé. */
  perteAvant: number;
  perteSimple: number | null;
  perteEtendu: number | null;
  /** Erreur du modèle retenu. */
  perteApres: number;
  modele: Modele | null;
  raison: string;
}

const r4 = (v: number) => Math.round(v * 10000) / 10000;

/**
 * Réentraîne un perceptron de reconnaissance. `n` : nombre d'entrées ; `actuel` : poids en service (n poids, ou
 * n + carrés et produits pour un modèle déjà étendu).
 */
export async function reentrainerPerceptron(samples: Array<{ x: number[]; y: number }>, n: number, actuel: Modele, pause?: Pause): Promise<Verdict> {
  const X = samples.map((s) => clean(s.x, n)), y = samples.map((s) => Math.max(0, Math.min(1, s.y)));
  const dejaEtendu = actuel.poids.length === tailleEtendue(n);
  const XE = X.length >= MIN_EXEMPLES_ETENDU || dejaEtendu ? X.map((x) => etendre(x, n)) : [];
  const perteAvant = r4(perte(dejaEtendu ? XE : X, y, actuel));
  const base = { exemples: X.length, perteAvant, perteSimple: null, perteEtendu: null, perteApres: perteAvant, modele: null };
  if (X.length < MIN_EXEMPLES) return { ...base, decision: 'garde', raison: `trop peu d'exemples (${X.length} sur ${MIN_EXEMPLES})` };
  const vs = await validationCroisee(X, y, { pause });
  // Aucune entrée ne distingue les cas mieux que la moyenne des réponses : le modèle simple est le taux de base.
  const plancher = vs.base <= vs.perte;
  const perteSimple = r4(Math.min(vs.perte, vs.base));
  // Modèle étendu essayé seulement s'il reste de l'erreur à gagner (40 exemples au moins).
  const ve = X.length >= MIN_EXEMPLES_ETENDU && perteSimple > 0.05 ? await validationCroisee(XE, y, { pause }) : null;
  const perteEtendu = ve ? r4(ve.perte) : null;
  // Le simple doit faire mieux que le modèle en service ; l'étendu doit en plus faire nettement mieux que le simple
  // (5 % et 0,02 de perte au moins : un gain infime ne justifie pas un modèle plus gros).
  const mieuxSimple = perteSimple < perteAvant * 0.98;
  const mieuxEtendu = perteEtendu !== null && perteEtendu < perteSimple * 0.95 && perteEtendu < perteSimple - 0.02 && perteEtendu < perteAvant * 0.98;
  if (mieuxEtendu) return { ...base, perteSimple, perteEtendu, decision: 'etendu', perteApres: perteEtendu!, modele: entrainer(XE, y, { l2: ve!.l2 }), raison: 'le modèle étendu calibre mieux que le simple sur des scans non vus' };
  if (mieuxSimple && plancher) return { ...base, perteSimple, perteEtendu, decision: 'simple', perteApres: perteSimple, modele: tauxDeBase(y, n, true), raison: 'aucune entrée ne distingue les cas : retour à la moyenne des réponses (le modèle en service faisait pire)' };
  if (mieuxSimple) return { ...base, perteSimple, perteEtendu, decision: 'simple', perteApres: perteSimple, modele: entrainer(X, y, { l2: vs.l2 }), raison: 'le modèle réentraîné fait mieux que celui en service' };
  return { ...base, perteSimple, perteEtendu, decision: 'garde', raison: 'le modèle en service fait déjà aussi bien' };
}

/**
 * Réentraîne un perceptron de réglage dont la bonne valeur est connue (ex. échelle : log de la cote réelle ÷ la cote
 * attendue). Régression linéaire, jugée par le carré moyen de l'écart en validation croisée ; `bornes` : sortie bornée
 * du perceptron. Modèle simple seulement.
 */
export async function reentrainerRegression(samples: Array<{ x: number[]; y: number }>, n: number, actuel: Modele, bornes: [number, number], pause?: Pause): Promise<Verdict> {
  const borne = (v: number) => Math.max(bornes[0], Math.min(bornes[1], v));
  const X = samples.map((s) => clean(s.x, n)), y = samples.map((s) => borne(s.y));
  const avant = X.reduce((s, x, i) => s + (borne(actuel.poids.slice(0, n).reduce((a, w, j) => a + w * x[j], actuel.biais)) - y[i]) ** 2, 0) / Math.max(1, X.length);
  // Erreurs en millièmes près (les écarts d'échelle sont petits) : six décimales gardées.
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  const perteAvant = r6(avant);
  const base = { exemples: X.length, perteAvant, perteSimple: null, perteEtendu: null, perteApres: perteAvant, modele: null };
  if (X.length < MIN_EXEMPLES) return { ...base, decision: 'garde', raison: `trop peu d'exemples (${X.length} sur ${MIN_EXEMPLES})` };
  const v = await validationCroisee(X, y, { lineaire: true, pause });
  const plancher = v.base <= v.perte;
  const perteSimple = r6(Math.min(v.perte, v.base));
  if (!(perteSimple < perteAvant * 0.98)) return { ...base, perteSimple, decision: 'garde', raison: 'le modèle en service fait déjà aussi bien' };
  if (plancher) return { ...base, perteSimple, decision: 'simple', perteApres: perteSimple, modele: tauxDeBase(y, n, false), raison: 'aucune entrée n’explique les écarts : correction moyenne seule' };
  return { ...base, perteSimple, decision: 'simple', perteApres: perteSimple, modele: entrainer(X, y, { l2: v.l2, lineaire: true }), raison: 'le modèle réentraîné fait mieux que celui en service' };
}

/** Empreinte d'un jeu d'exemples : inchangée → rien de nouveau à apprendre depuis la dernière réadaptation. */
export function empreinte(samples: Array<{ x: number[]; y: number }>): string {
  let h = 2166136261;
  const mix = (v: number) => {
    h ^= Math.round((Number.isFinite(v) ? v : 0) * 1e4) | 0;
    h = Math.imul(h, 16777619);
  };
  for (const s of samples) {
    mix(s.y);
    for (const v of s.x) mix(v);
  }
  return `${samples.length}:${(h >>> 0).toString(16)}`;
}
