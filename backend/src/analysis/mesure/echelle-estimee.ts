/**
 * Échelle estimée : profondeur des repères en mm sans échelle saisie.
 *
 * Chaque échelle saisie par l'utilisateur (distance réelle X butée → pointe et / ou Y côté plat → dent la plus haute)
 * est enregistrée avec ce qui décrit la clé et son zoom : type (ébauche ou clé taillée), nombre de profils, longueur et
 * largeur en px, taille de la photo. L'estimation pour une nouvelle clé se fait en deux temps :
 * 1. pondération — moyenne pondérée des cotes réelles déjà saisies, où une clé compte d'autant plus qu'elle ressemble à
 *    la nouvelle (mêmes proportions largeur ÷ longueur, même type, même nombre de profils) ; des cotes typiques servent
 *    de point de départ tant que peu d'échelles sont saisies ;
 * 2. perceptrons — « echelle-estimee/longueur » et « echelle-estimee/hauteur » corrigent cette moyenne d'après le zoom (taille de la clé
 *    dans la photo, taille de la photo) et le type ; ils apprennent à chaque échelle saisie l'écart entre la cote
 *    réelle et la moyenne pondérée.
 * La conversion mm/px est la cote estimée ÷ la même cote en px sur la photo (le zoom) ; les deux axes sont réunis en
 * une seule échelle. Partie pure, testable sans base.
 */
export type TypeCle = 'taillee' | 'ebauche';

export interface EchelleSaisie {
  cleType: TypeCle | null;
  nbProfils: number | null;
  /** Butée → pointe sur la photo (px). */
  longueurPx: number;
  /** Côté plat → dent la plus haute sur la photo (px). */
  largeurPx: number | null;
  /** Distances réelles saisies (mm) ; null pour l'axe non saisi. */
  longueurMm: number | null;
  largeurMm: number | null;
  photoW: number | null;
  photoH: number | null;
}
export type EchelleQuery = Omit<EchelleSaisie, 'longueurMm' | 'largeurMm'>;

export interface EchelleEstimee {
  /** Conversion estimée (mm par px), la même sur X et Y. */
  mmPerPx: number;
  /** Cotes estimées de cette clé (mm). */
  longueurMm: number;
  largeurMm: number | null;
  /** Échelles saisies qui ressemblent assez à cette clé pour compter. */
  echantillons: number;
  /** Incertitude de l'estimation (± %). */
  incertitudePct: number;
  /** apprise : d'après les échelles saisies ; typique : cotes typiques seulement (aucune échelle ressemblante). */
  source: 'apprise' | 'typique';
  /** Écart entre l'échelle tirée de X et celle tirée de Y (%), null avec un seul axe. */
  ecartXYPct: number | null;
}

/**
 * Cotes typiques d'une clé plate de cylindre (point de départ sans échelle saisie) : 28,5 mm de la butée à la pointe,
 * 9,5 mm du côté plat à la dent la plus haute. Elles comptent pour une demi-échelle saisie, avec ± 15 %.
 */
export const TYPIQUE = { longueurMm: 28.5, largeurMm: 9.5, poids: 0.5, sigma: 0.15 };
/** Cotes saisies plausibles pour une clé plate (une saisie hors de ces bornes n'est pas apprise). */
export const BORNES = { longueurMm: [12, 80], largeurMm: [3, 25] } as const;

/** Entrées des perceptrons d'échelle : type de clé et zoom. */
export const ZOOM_FEATURES = ['clé taillée', 'double profil', 'largeur / longueur', 'longueur / diagonale photo', 'taille photo (log)', 'longueur px (log)'];

const fini = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const ratio = (s: { longueurPx: number; largeurPx: number | null }) => (fini(s.largeurPx) && s.largeurPx > 0 && s.longueurPx > 0 ? s.largeurPx / s.longueurPx : null);

export function zoomFeatures(q: EchelleQuery): number[] {
  const diag = fini(q.photoW) && fini(q.photoH) ? Math.hypot(q.photoW, q.photoH) : 0;
  return [
    q.cleType === 'taillee' ? 1 : 0,
    q.nbProfils === 2 ? 1 : 0,
    ratio(q) ?? 0.33,
    diag > 0 ? Math.min(1, q.longueurPx / diag) : 0.5,
    diag > 0 ? Math.min(1, Math.log10(Math.max(1, (q.photoW as number) * (q.photoH as number))) / 8) : 0.75,
    Math.min(1, Math.log10(Math.max(1, q.longueurPx)) / 4),
  ].map(r4);
}

/** Saisie plausible sur un axe. */
export const plausible = (axe: 'x' | 'y', mm: number) => {
  const [a, b] = axe === 'x' ? BORNES.longueurMm : BORNES.largeurMm;
  return fini(mm) && mm >= a && mm <= b;
};

/** Poids d'une échelle saisie pour une clé : proportions voisines (écart type 0,05), même type, même nombre de profils. */
export function poids(s: EchelleSaisie, q: EchelleQuery): number {
  const a = ratio(s), b = ratio(q);
  const forme = a !== null && b !== null ? Math.exp(-(((a - b) / 0.05) ** 2)) : 0.5;
  const type = s.cleType && q.cleType && s.cleType !== q.cleType ? 0.6 : 1;
  const profils = s.nbProfils && q.nbProfils && s.nbProfils !== q.nbProfils ? 0.7 : 1;
  return forme * type * profils;
}

/** Moyenne pondérée (en log) d'une cote réelle sur les échelles saisies, cote typique comprise. */
function moyenne(samples: EchelleSaisie[], q: EchelleQuery, axe: 'x' | 'y') {
  const typ = axe === 'x' ? TYPIQUE.longueurMm : TYPIQUE.largeurMm;
  let sw = TYPIQUE.poids, sl = TYPIQUE.poids * Math.log(typ), n = 0;
  const vus: Array<[number, number]> = [];
  for (const s of samples) {
    const mm = axe === 'x' ? s.longueurMm : s.largeurMm;
    if (!fini(mm) || !plausible(axe, mm)) continue;
    const w = poids(s, q);
    if (w < 0.02) continue;
    sw += w;
    sl += w * Math.log(mm);
    vus.push([w, Math.log(mm)]);
    if (w >= 0.2) n++;
  }
  const log = sl / sw;
  const variance = (vus.reduce((a, [w, l]) => a + w * (l - log) ** 2, 0) + TYPIQUE.poids * (TYPIQUE.sigma ** 2 + (Math.log(typ) - log) ** 2)) / sw;
  return { log, poids: sw, n, variance };
}

/**
 * Cote attendue d'après la pondération seule (sans perceptron) : sert de base à l'apprentissage — le perceptron de l'axe
 * apprend log(cote saisie ÷ cette cote).
 */
export function coteAttendue(samples: EchelleSaisie[], q: EchelleQuery, axe: 'x' | 'y'): number {
  return Math.exp(moyenne(samples, q, axe).log);
}

/**
 * Échelle estimée d'une clé. `corr` : sorties des perceptrons (log du facteur appliqué à la longueur et à la hauteur),
 * 0 tant qu'ils ne sont pas entraînés. null si la clé n'est pas mesurée sur la photo.
 */
export function estimerEchelle(samples: EchelleSaisie[], q: EchelleQuery, corr: { longueur: number; hauteur: number } = { longueur: 0, hauteur: 0 }): EchelleEstimee | null {
  if (!fini(q.longueurPx) || q.longueurPx <= 0) return null;
  const x = moyenne(samples, q, 'x');
  const X = Math.exp(x.log + corr.longueur);
  const kx = X / q.longueurPx;
  let k = kx, variance = x.variance, ecart: number | null = null, n = x.n;
  if (fini(q.largeurPx) && q.largeurPx > 0) {
    const y = moyenne(samples, q, 'y');
    const ky = Math.exp(y.log + corr.hauteur) / q.largeurPx;
    // Une photo a la même échelle dans les deux sens : X et Y sont réunis, chacun selon le poids de ses échelles saisies.
    const lk = (x.poids * Math.log(kx) + y.poids * Math.log(ky)) / (x.poids + y.poids);
    k = Math.exp(lk);
    const d = Math.log(kx / ky);
    ecart = Math.round(Math.abs(d) * 100);
    variance = (x.poids * x.variance + y.poids * y.variance) / (x.poids + y.poids) + (d / 2) ** 2;
    n = Math.max(x.n, y.n);
  }
  // Plus il y a d'échelles ressemblantes, plus la moyenne est sûre (l'écart type de la moyenne diminue).
  const incertitudePct = Math.max(3, Math.min(40, Math.round((100 * Math.sqrt(variance)) / Math.sqrt(1 + Math.min(n, 15) / 3))));
  return {
    mmPerPx: Math.round(k * 1e6) / 1e6,
    longueurMm: Math.round(k * q.longueurPx * 100) / 100,
    largeurMm: fini(q.largeurPx) && q.largeurPx > 0 ? Math.round(k * q.largeurPx * 100) / 100 : null,
    echantillons: n,
    incertitudePct,
    source: n > 0 ? 'apprise' : 'typique',
    ecartXYPct: ecart,
  };
}
