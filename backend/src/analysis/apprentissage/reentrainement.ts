/**
 * Réentraînement du modèle sur les scans corrigés par leur formulaire.
 *
 * En service, chaque questionnaire ne donne qu'un petit pas à chaque perceptron : le premier scan pèse peu, le dernier
 * beaucoup, et un scan corrigé deux fois compte deux fois. Le réentraînement reprend TOUS les scans corrigés (réponses
 * fusionnées, la plus récente à chaque question) avec les descripteurs enregistrés à leur scan, et recalcule d'un coup
 * les perceptrons de reconnaissance — ceux dont la bonne réponse est connue (oui / non) : ombre restée, clé rognée,
 * butée, pointe et axe fiables, cran ou dent, creux vrai ou faux, type de clé, double profil, orientation, netteté…
 *
 * Pour chacun :
 * 1. erreur du modèle en service sur ces scans (perte logarithmique) ;
 * 2. modèle SIMPLE réentraîné (régression logistique), jugé en validation croisée — sur des scans qu'il n'a pas vus ;
 * 3. modèle ÉTENDU (entrées + carrés + produits deux à deux), jugé de même, dès 40 exemples ;
 * 4. le modèle en service n'est remplacé que si le réentraîné fait mieux d'au moins 2 % ; la taille n'augmente que si
 *    l'étendu fait nettement mieux que le simple (5 % et 0,02 de perte au moins). Sinon rien ne change.
 * Les perceptrons de réglage (décalages appris pas à pas) ne sont pas réentraînés : leur cible n'est pas une valeur
 * connue mais « un peu plus » ou « un peu moins ». Partie pure, testable sans base.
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
  if (r.ombre === 'ombre' || r.detourage === 'fond') t('detourage', 'ombre-restee', photo, 1);
  if (r.ombre === 'rogne' || r.detourage === 'rogne') t('detourage', 'cle-rognee', photo, 1);
  if (r.ombre === 'ok' || r.ombre === 'sans' || r.detourage === 'ok') {
    t('detourage', 'ombre-restee', photo, 0);
    t('detourage', 'cle-rognee', photo, 0);
  }
  if (r.butee) {
    t('butee', 'fiabilite', cle, r.butee === 'ok' ? 1 : 0);
    t('cran', 'est-cran', d.marche, r.butee === 'ok' ? 1 : 0);
    t('cran', 'sous-outils', d.cran10, r.butee === 'ok' ? 1 : 0);
  }
  if (r.pointe) t('pointe', 'fiabilite', d.bout, r.pointe === 'ok' ? 1 : 0);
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

/**
 * Régression logistique par descente de gradient sur le lot complet. Les entrées sont centrées et réduites le temps du
 * calcul (toutes pèsent pareil, la descente converge vite), puis les poids sont ramenés aux entrées d'origine ; une
 * légère pénalité sur les poids évite de coller à quelques exemples. Déterministe.
 */
export function entrainer(X: number[][], y: number[], o: { epoques?: number; l2?: number } = {}): Modele {
  const n = X[0]?.length ?? 0, m = X.length;
  if (!m) return { poids: new Array(n).fill(0), biais: 0 };
  const moy = Array.from({ length: n }, (_, j) => X.reduce((s, x) => s + x[j], 0) / m);
  const ect = Array.from({ length: n }, (_, j) => Math.sqrt(X.reduce((s, x) => s + (x[j] - moy[j]) ** 2, 0) / m));
  // Entrée constante : aucun poids (elle ne distingue rien).
  const Z = X.map((x) => x.map((v, j) => (ect[j] > 1e-9 ? (v - moy[j]) / ect[j] : 0)));
  const w = new Array(n).fill(0);
  let b = 0;
  const l2 = o.l2 ?? 0.01;
  const pas = Math.min(1, 4 / (1 + n));
  for (let e = 0; e < (o.epoques ?? 600); e++) {
    const g = new Array(n).fill(0);
    let gb = 0;
    for (let i = 0; i < m; i++) {
      const err = sortie({ poids: w, biais: b }, Z[i]) - y[i];
      for (let j = 0; j < n; j++) g[j] += err * Z[i][j];
      gb += err;
    }
    for (let j = 0; j < n; j++) w[j] -= pas * (g[j] / m + l2 * w[j]);
    b -= pas * (gb / m);
  }
  const poids = w.map((v, j) => (ect[j] > 1e-9 ? v / ect[j] : 0));
  return { poids, biais: b - poids.reduce((s, v, j) => s + v * moy[j], 0) };
}

/** Pénalités essayées : la meilleure en validation croisée est gardée (modèle simple et modèle étendu jugés à armes égales). */
const PENALITES = [0.03, 0.003, 0.0003];

/**
 * Perte en validation croisée (k parts : un exemple sur k mis de côté à tour de rôle, le modèle ne l'a jamais vu), pour
 * la meilleure pénalité. Rend la perte et la pénalité retenue.
 */
export function validationCroisee(X: number[][], y: number[], k = 5): { perte: number; l2: number } {
  const n = X.length;
  const parts = Math.max(2, Math.min(k, n));
  let best = { perte: Infinity, l2: PENALITES[0] };
  for (const l2 of PENALITES) {
    let s = 0;
    for (let p = 0; p < parts; p++) {
      const test = (i: number) => i % parts === p;
      const m = entrainer(X.filter((_, i) => !test(i)), y.filter((_, i) => !test(i)), { l2, epoques: 300 });
      const Xt = X.filter((_, i) => test(i)), yt = y.filter((_, i) => test(i));
      s += perte(Xt, yt, m) * Xt.length;
    }
    if (s / n < best.perte) best = { perte: s / n, l2 };
  }
  return best;
}

/** Exemples minimum pour réentraîner un perceptron, et pour essayer le modèle étendu. */
export const MIN_EXEMPLES = 8;
export const MIN_EXEMPLES_ETENDU = 40;

export interface Verdict {
  /** garde : modèle en service gardé ; simple / etendu : remplacé par le modèle réentraîné de cette taille. */
  decision: 'garde' | 'simple' | 'etendu';
  exemples: number;
  /** Perte du modèle en service, du simple et de l'étendu (validation croisée) ; null : non essayé. */
  perteAvant: number;
  perteSimple: number | null;
  perteEtendu: number | null;
  /** Perte du modèle retenu. */
  perteApres: number;
  modele: Modele | null;
  raison: string;
}

/**
 * Réentraîne un perceptron de reconnaissance. `n` : nombre d'entrées ; `actuel` : poids en service (n poids, ou
 * n + carrés et produits pour un modèle déjà étendu).
 */
export function reentrainerPerceptron(samples: Array<{ x: number[]; y: number }>, n: number, actuel: Modele): Verdict {
  const r4 = (v: number) => Math.round(v * 10000) / 10000;
  const X = samples.map((s) => clean(s.x, n)), y = samples.map((s) => Math.max(0, Math.min(1, s.y)));
  const XE = X.map((x) => etendre(x, n));
  const dejaEtendu = actuel.poids.length === tailleEtendue(n);
  const perteAvant = r4(perte(dejaEtendu ? XE : X, y, actuel));
  const base = { exemples: X.length, perteAvant, perteSimple: null, perteEtendu: null, perteApres: perteAvant, modele: null };
  if (X.length < MIN_EXEMPLES) return { ...base, decision: 'garde', raison: `trop peu d'exemples (${X.length} sur ${MIN_EXEMPLES})` };
  const vs = validationCroisee(X, y);
  const ve = X.length >= MIN_EXEMPLES_ETENDU ? validationCroisee(XE, y) : null;
  const perteSimple = r4(vs.perte), perteEtendu = ve ? r4(ve.perte) : null;
  // Le simple doit faire mieux que le modèle en service ; l'étendu doit en plus faire nettement mieux que le simple
  // (5 % et 0,02 de perte au moins : un gain infime ne justifie pas un modèle plus gros).
  const mieuxSimple = perteSimple < perteAvant * 0.98;
  const mieuxEtendu = perteEtendu !== null && perteEtendu < perteSimple * 0.95 && perteEtendu < perteSimple - 0.02 && perteEtendu < perteAvant * 0.98;
  if (mieuxEtendu) return { ...base, perteSimple, perteEtendu, decision: 'etendu', perteApres: perteEtendu!, modele: entrainer(XE, y, { l2: ve!.l2 }), raison: 'le modèle étendu calibre mieux que le simple sur des scans non vus' };
  if (mieuxSimple) return { ...base, perteSimple, perteEtendu, decision: 'simple', perteApres: perteSimple, modele: entrainer(X, y, { l2: vs.l2 }), raison: 'le modèle réentraîné fait mieux que celui en service' };
  return { ...base, perteSimple, perteEtendu, decision: 'garde', raison: 'le modèle en service fait déjà aussi bien' };
}
