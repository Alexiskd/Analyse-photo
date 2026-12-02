/** Page de connexion obligatoire, réservée aux comptes existants. « Mot de passe oublié ? » passe par les 3 questions. */
import { useState, type FormEvent, type ReactElement } from 'react';
import type { Session } from '../../../shared/types';
import { api } from '../api';

type Etape = 'connexion' | 'nom' | 'questions' | 'fait';

export function Connexion({ surConnexion }: { surConnexion: (s: Session) => void }): ReactElement {
  const [etape, setEtape] = useState<Etape>('connexion');
  const [nom, setNom] = useState('');
  const [mdp, setMdp] = useState('');
  const [questions, setQuestions] = useState<string[]>([]);
  const [reponses, setReponses] = useState(['', '', '']);
  const [nouveau, setNouveau] = useState('');
  const [erreur, setErreur] = useState('');
  const [attente, setAttente] = useState(false);

  const soumettre = async (e: FormEvent, action: () => Promise<void>) => {
    e.preventDefault();
    setErreur('');
    setAttente(true);
    try {
      await action();
    } catch (err) {
      setErreur(err instanceof Error ? err.message : 'Erreur.');
    } finally {
      setAttente(false);
    }
  };

  return (
    <main className="connexion">
      <div className="carte">
        <img src="/logo.webp" alt="" width={56} height={56} />
        <h1>Cléservia Scan</h1>

        {etape === 'connexion' && (
          <form onSubmit={(e) => soumettre(e, async () => surConnexion(await api.connexion(nom, mdp)))}>
            <label className="champ">
              <span>Nom d’utilisateur</span>
              <input autoFocus autoComplete="username" value={nom} onChange={(e) => setNom(e.target.value)} required />
            </label>
            <label className="champ">
              <span>Mot de passe</span>
              <input type="password" autoComplete="current-password" value={mdp} onChange={(e) => setMdp(e.target.value)} required />
            </label>
            <button className="bouton bouton-accent" disabled={attente}>Se connecter</button>
            <button type="button" className="lien" onClick={() => { setErreur(''); setEtape('nom'); }}>Mot de passe oublié ?</button>
          </form>
        )}

        {etape === 'nom' && (
          <form onSubmit={(e) => soumettre(e, async () => { setQuestions((await api.questions(nom)).questions); setEtape('questions'); })}>
            <label className="champ">
              <span>Nom d’utilisateur</span>
              <input autoFocus value={nom} onChange={(e) => setNom(e.target.value)} required />
            </label>
            <button className="bouton bouton-accent" disabled={attente}>Continuer</button>
            <button type="button" className="lien" onClick={() => setEtape('connexion')}>Retour</button>
          </form>
        )}

        {etape === 'questions' && (
          <form onSubmit={(e) => soumettre(e, async () => { await api.motDePasse(nom, reponses, nouveau); setMdp(''); setEtape('fait'); })}>
            {questions.map((q, i) => (
              <label className="champ" key={q}>
                <span>{q}</span>
                <input value={reponses[i]} onChange={(e) => setReponses(reponses.map((r, k) => (k === i ? e.target.value : r)))} required />
              </label>
            ))}
            <label className="champ">
              <span>Nouveau mot de passe (8 caractères au moins)</span>
              <input type="password" autoComplete="new-password" minLength={8} value={nouveau} onChange={(e) => setNouveau(e.target.value)} required />
            </label>
            <button className="bouton bouton-accent" disabled={attente}>Changer le mot de passe</button>
            <button type="button" className="lien" onClick={() => setEtape('connexion')}>Retour</button>
          </form>
        )}

        {etape === 'fait' && (
          <div className="formulaire">
            <p>Mot de passe changé.</p>
            <button className="bouton bouton-accent" onClick={() => setEtape('connexion')}>Se connecter</button>
          </div>
        )}

        {erreur && <p className="erreur" role="alert">{erreur}</p>}
      </div>
    </main>
  );
}
