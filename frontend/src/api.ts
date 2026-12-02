/** Appels à l'API de l'app (même origine, session portée par le cookie httpOnly). */
import type { Ebauche, EbaucheModif, LigneRapport, Modele, ScanEnvoi, ScanRecu, Session } from '../../shared/types';

export class ErreurApi extends Error {
  constructor(
    message: string,
    readonly statut: number,
  ) {
    super(message);
  }
}

async function appeler<T>(methode: 'GET' | 'POST' | 'PUT', chemin: string, corps?: unknown): Promise<T> {
  let reponse: Response;
  try {
    reponse = await fetch(`/api/${chemin}`, {
      method: methode,
      credentials: 'same-origin',
      headers: corps === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: corps === undefined ? undefined : JSON.stringify(corps),
    });
  } catch {
    throw new ErreurApi('Serveur injoignable. Vérifie la connexion.', 0);
  }
  if (!reponse.ok) {
    const detail = (await reponse.json().catch(() => null)) as { message?: string | string[] } | null;
    const message = Array.isArray(detail?.message) ? detail.message.join(' ') : detail?.message;
    throw new ErreurApi(message ?? (reponse.status === 403 ? 'Accès refusé depuis cette adresse.' : `Erreur ${reponse.status}.`), reponse.status);
  }
  return (await reponse.json()) as T;
}

export const api = {
  moi: () => appeler<Session>('GET', 'auth/moi'),
  connexion: (nom: string, mdp: string) => appeler<Session>('POST', 'auth/connexion', { nom, mdp }),
  deconnexion: () => appeler<{ ok: true }>('POST', 'auth/deconnexion'),
  questions: (nom: string) => appeler<{ questions: string[] }>('POST', 'auth/questions', { nom }),
  motDePasse: (nom: string, reponses: string[], nouveau: string) => appeler<{ ok: true }>('POST', 'auth/mot-de-passe', { nom, reponses, nouveau }),

  modele: () => appeler<Modele>('GET', 'scans/modele'),
  enregistrerScan: (scan: ScanEnvoi) => appeler<ScanRecu>('POST', 'scans', scan),

  catalogue: () => appeler<Ebauche[]>('GET', 'catalogue'),
  modifierEbauche: (reference: string, modif: EbaucheModif) => appeler<Ebauche>('PUT', `catalogue/${encodeURIComponent(reference)}`, modif),

  rapport: () => appeler<LigneRapport[]>('GET', 'rapport'),
  lienCsv: (groupe: string) => `/api/rapport/csv${groupe ? `?groupe=${encodeURIComponent(groupe)}` : ''}`,
  lienExport: '/api/rapport/export',
  lienImage: (id: string) => `/api/rapport/${id}/image`,
};

/** Nombre affiché à la française, avec un nombre fixe de décimales. */
export const nombreFr = (v: number, decimales = 3): string => v.toFixed(decimales).replace('.', ',');

/** Champ numérique tapé à la française ou à l'anglaise ; null si vide ou invalide. */
export function lireNombre(texte: string): number | null {
  const v = Number(texte.trim().replace(',', '.'));
  return texte.trim() && Number.isFinite(v) && v > 0 ? v : null;
}
