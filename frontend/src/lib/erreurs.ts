/**
 * Erreurs lisibles : toute erreur (réseau, serveur, affichage) est traduite en quatre lignes — ce qui a échoué, la
 * cause probable, quoi faire, et le détail technique (replié) — au lieu d'un message brut ou d'une fenêtre « alert ».
 */

/** Erreur d'un appel au serveur, avec le code HTTP (0 : pas de réponse du tout) et l'adresse appelée. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly url: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ErreurLisible {
  /** Ce qui a échoué, en une phrase courte. */
  titre: string;
  /** Cause probable, en clair. */
  cause: string;
  /** Ce que l'utilisateur peut faire. */
  action: string;
  /** Détail technique (code, adresse, message d'origine), affiché replié. */
  detail: string;
  /** Un nouvel essai a des chances de réussir. */
  reessayable: boolean;
  /** Étape du chargement concernée (libellé), si connue. */
  etape?: string;
}

const CONSEIL_PHOTO = 'Posez la clé à plat sur un fond uni et clair, bien éclairée, entière dans le cadre, puis réimportez la photo.';

/** Traduit une erreur en message lisible. `etape` : libellé de l'étape en cours (ex. « Détourage de la clé »). */
export function expliquer(e: unknown, etape?: string): ErreurLisible {
  const message = e instanceof Error ? e.message : String(e);
  const api = e instanceof ApiError ? e : null;
  const detail = api ? `${api.status ? `code ${api.status}` : 'aucune réponse'} · ${api.url.split('?')[0]} · ${message}` : `${e instanceof Error ? e.name : 'erreur'} · ${message}`;
  const out = (titre: string, cause: string, action: string, reessayable: boolean): ErreurLisible => ({ titre, cause, action, detail, reessayable, etape });
  const reseau = (api && api.status === 0) || /failed to fetch|networkerror|load failed|network request failed/i.test(message);
  if (reseau) return out('Pas de connexion au serveur', 'La connexion internet est coupée, ou le serveur est injoignable.', 'Vérifiez votre connexion, puis réessayez.', true);
  if (api) {
    const s = api.status;
    if (s === 502 || s === 503 || s === 504)
      return out(
        'Le serveur ne répond pas',
        'Il redémarre (mise à jour, ou réveil de l’hébergement après une pause) ou il est occupé par une autre analyse.',
        'Attendez une trentaine de secondes puis réessayez. La photo n’est pas perdue.',
        true,
      );
    if (s === 413) return out('Photo trop lourde', 'Le fichier dépasse la taille acceptée par le serveur.', 'Reprenez la photo en qualité normale, ou réduisez-la, puis réimportez-la.', false);
    if (s === 404) return out('Photo introuvable sur le serveur', 'Le serveur a redémarré et n’a pas pu relire cette photo.', 'Réimportez la photo.', false);
    if (s === 429) return out('Trop de demandes à la fois', 'Le serveur limite le nombre d’analyses en même temps.', 'Patientez quelques secondes puis réessayez.', true);
    if (s === 400 && /illisible|format|heic/i.test(message)) return out('Photo illisible', message, 'Utilisez une photo JPEG, PNG ou WebP (iPhone : format « Le plus compatible »).', false);
    if (s === 422 && /en cours/i.test(message)) return out('Détourage pas encore terminé', 'Le serveur calcule encore le contour de la clé.', 'Patientez quelques secondes puis réessayez.', true);
    if (s === 422 && /aucune clé|introuvable|impossible|non détect/i.test(message)) return out('Clé non trouvée sur la photo', message, CONSEIL_PHOTO, false);
    if (s >= 500) return out('Erreur interne du serveur', 'Le calcul a échoué sur cette photo.', 'Réessayez ; si l’erreur revient, réimportez la photo ou transmettez le détail technique.', true);
    if (s >= 400) return out('Demande refusée par le serveur', message, 'Réimportez la photo ; si l’erreur revient, transmettez le détail technique.', false);
  }
  if (e instanceof Error && /InvalidStateError|drawImage|canvas|IndexSizeError/i.test(`${e.name} ${message}`))
    return out('Problème d’affichage de la photo', 'Le navigateur n’a pas pu dessiner la photo (zone d’affichage vide ou photo pas encore chargée).', 'Rechargez la page (F5) : le scan est enregistré, rien n’est perdu.', false);
  if (/décodage|decode|illisible/i.test(message)) return out('Photo illisible', 'Le navigateur n’a pas pu ouvrir ce fichier.', 'Utilisez une photo JPEG, PNG ou WebP.', false);
  return out('Une étape a échoué', message || 'Erreur inconnue.', 'Réessayez ; si l’erreur revient, réimportez la photo.', true);
}

/** Message d'une ligne (bandeau d'information) : titre + action. */
export const resumeErreur = (e: unknown, etape?: string) => {
  const x = expliquer(e, etape);
  return `${etape ? `${etape} : ` : ''}${x.titre.toLowerCase()} — ${x.action}`;
};
