/**
 * Services externes de reconnaissance (Google Cloud Vision, Claude) : ce qu'ils ont en commun — erreur lisible avec le
 * lien de la console qui la règle, limite mensuelle réglable, mois de comptage, et trace de chaque essai de la chaîne
 * Google → Claude → outil de l'app.
 */

/** Refus d'un service : message lisible, lien direct de sa console, et « quota » si une limite est en cause. */
export class ServiceError extends Error {
  constructor(
    message: string,
    public readonly lien?: string,
    public readonly quota = false,
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

/** Un essai de la chaîne de reconnaissance. */
export interface Essai {
  source: 'google' | 'claude' | 'app';
  /** ok : reconnue ; rien : pas reconnue ; limite : limite du mois ou quota atteint ; sans-cle : pas de clé ; erreur : refus ou panne. */
  etat: 'ok' | 'rien' | 'limite' | 'sans-cle' | 'erreur';
  message: string;
  /** Lien direct de la console qui règle une limite ou une erreur. */
  lien?: string;
}

/** Limite mensuelle lue dans une variable d'environnement (entier ≥ 0 ; 0 : service jamais appelé), sinon la valeur par défaut. */
export function limiteEnv(env: string | undefined, defaut: number): number {
  const n = Number(env);
  return env !== undefined && env.trim() !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : defaut;
}

/** Mois de comptage (AAAA-MM, temps universel). */
export const moisUsage = (d: Date = new Date()) => d.toISOString().slice(0, 7);
