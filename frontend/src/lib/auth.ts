/** Connexion à l'app : session dans un cookie HttpOnly posé par le serveur (jeton JWT), jamais lue ici. */
export interface Moi {
  nom: string;
  role: 'admin' | 'client';
  abonnement: string;
}

export class AuthErreur extends Error {
  constructor(message: string, public status: number, public paiement?: string) {
    super(message);
  }
}

async function appel<T>(chemin: string, corps?: unknown): Promise<T> {
  const res = await fetch(`/api/auth/${chemin}`, {
    method: corps === undefined ? 'GET' : 'POST',
    headers: corps === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: corps === undefined ? undefined : JSON.stringify(corps),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string | string[]; paiement?: string };
  if (!res.ok) {
    const m = Array.isArray(json.message) ? json.message.join(', ') : json.message;
    throw new AuthErreur(m || `Erreur ${res.status}`, res.status, json.paiement);
  }
  return json;
}

export const moi = () => appel<Moi>('moi');
export const questions = () => appel<string[]>('questions');
export const connexion = (nom: string, mdp: string) => appel<Moi>('connexion', { nom, mdp });
export const inscription = (nom: string, mdp: string, qs: Array<{ q: string; reponse: string }>) => appel<{ paiement: string }>('inscription', { nom, mdp, questions: qs });
export const questionsDe = (nom: string) => appel<{ questions: string[] }>('questions-utilisateur', { nom });
export const changerMdp = (nom: string, reponses: string[], nouveau: string) => appel<{ ok: boolean }>('mot-de-passe', { nom, reponses, nouveau });
export const deconnexion = () => appel<{ ok: boolean }>('deconnexion', {});
