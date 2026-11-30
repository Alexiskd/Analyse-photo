import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import * as auth from '../lib/auth';

type Onglet = 'connexion' | 'inscription' | 'oubli';

const champ =
  'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-200';
const bouton =
  'w-full rounded-full bg-[#1f3a5f] px-4 py-2.5 text-sm font-semibold text-white shadow transition hover:bg-[#274a78] active:scale-[0.98] disabled:opacity-50';

function Champ({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-semibold text-slate-600">{label}</span>
      {children}
    </label>
  );
}

/**
 * Page de connexion, avant tout accès à l'app : connexion, inscription (nom d'utilisateur, mot de passe, trois
 * questions personnelles, puis abonnement de 89,99 € par mois réglé sur Stripe) ; « Mot de passe oublié ? » sous la
 * connexion ouvre les trois questions personnelles. La session est un cookie HttpOnly posé par le serveur.
 */
export function Connexion({ onConnecte }: { onConnecte: (m: auth.Moi) => void }) {
  const [onglet, setOnglet] = useState<Onglet>('connexion');
  const [nom, setNom] = useState('');
  const [mdp, setMdp] = useState('');
  const [mdp2, setMdp2] = useState('');
  const [liste, setListe] = useState<string[]>([]);
  const [choix, setChoix] = useState<Array<{ q: string; reponse: string }>>([
    { q: '', reponse: '' },
    { q: '', reponse: '' },
    { q: '', reponse: '' },
  ]);
  const [mesQuestions, setMesQuestions] = useState<string[] | null>(null);
  const [reponses, setReponses] = useState(['', '', '']);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [occupe, setOccupe] = useState(false);

  useEffect(() => {
    auth.questions().then(setListe).catch(() => undefined);
    const r = new URLSearchParams(window.location.search).get('abonnement');
    if (r === 'annule') setMessage({ ok: false, texte: 'Paiement annulé : le compte sera actif une fois l’abonnement réglé.' });
    if (r === 'erreur') setMessage({ ok: false, texte: 'Paiement non confirmé par Stripe. Reconnectez-vous pour réessayer.' });
    if (r) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const changer = (o: Onglet) => {
    setOnglet(o);
    setMessage(null);
    setMesQuestions(null);
  };
  const lancer = async (f: () => Promise<void>) => {
    setOccupe(true);
    setMessage(null);
    try {
      await f();
    } catch (e) {
      const err = e as auth.AuthErreur;
      if (err.paiement) {
        setMessage({ ok: true, texte: 'Abonnement à régler : ouverture du paiement Stripe…' });
        window.location.href = err.paiement;
        return;
      }
      setMessage({ ok: false, texte: err.message });
    } finally {
      setOccupe(false);
    }
  };

  const seConnecter = (e: FormEvent) => {
    e.preventDefault();
    void lancer(async () => onConnecte(await auth.connexion(nom.trim(), mdp)));
  };
  const sInscrire = (e: FormEvent) => {
    e.preventDefault();
    if (mdp !== mdp2) return setMessage({ ok: false, texte: 'Les deux mots de passe sont différents.' });
    if (new Set(choix.map((c) => c.q)).size !== 3 || choix.some((c) => !c.q || c.reponse.trim().length < 2))
      return setMessage({ ok: false, texte: 'Choisissez trois questions différentes et répondez à chacune.' });
    void lancer(async () => {
      const { paiement } = await auth.inscription(nom.trim(), mdp, choix);
      setMessage({ ok: true, texte: 'Compte créé : ouverture du paiement Stripe (89,99 € par mois)…' });
      window.location.href = paiement;
    });
  };
  const oubli = (e: FormEvent) => {
    e.preventDefault();
    if (!mesQuestions) return void lancer(async () => setMesQuestions((await auth.questionsDe(nom.trim())).questions));
    if (mdp !== mdp2) return setMessage({ ok: false, texte: 'Les deux mots de passe sont différents.' });
    void lancer(async () => {
      await auth.changerMdp(nom.trim(), reponses, mdp);
      setOnglet('connexion');
      setMesQuestions(null);
      setReponses(['', '', '']);
      setMdp('');
      setMdp2('');
      setMessage({ ok: true, texte: 'Mot de passe changé : connectez-vous.' });
    });
  };

  return (
    <div className="grid min-h-[100dvh] place-items-center bg-gradient-to-br from-slate-900 via-[#1f3a5f] to-sky-800 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white/95 p-6 shadow-2xl ring-1 ring-white/30 sm:p-8">
        <div className="mb-5 flex items-center gap-3">
          <div className="logo-scintille grid h-12 w-12 shrink-0 place-items-center rounded-xl ring-1 ring-sky-300/40">
            <img src="/logo.webp" alt="" width={48} height={48} className="h-12 w-12" draggable={false} />
            <span className="etincelle e1" aria-hidden="true" />
            <span className="etincelle e2" aria-hidden="true" />
            <span className="etincelle e3" aria-hidden="true" />
          </div>
          <div>
            <h1 className="m-0 text-lg font-bold text-[#1f3a5f]">Analyse Photo clé plate</h1>
            <p className="m-0 text-xs text-slate-500">Profondeur des creux à l’échelle réelle</p>
          </div>
        </div>
        <div className="mb-5 grid grid-cols-2 gap-1 rounded-full bg-slate-100 p-1 text-xs font-semibold">
          {(
            [
              ['connexion', 'Connexion'],
              ['inscription', 'Inscription'],
            ] as const
          ).map(([o, l]) => (
            <button
              key={o}
              type="button"
              onClick={() => changer(o)}
              className={`rounded-full py-1.5 transition ${onglet === o || (o === 'connexion' && onglet === 'oubli') ? 'bg-white text-[#1f3a5f] shadow' : 'text-slate-500 hover:text-slate-800'}`}
            >
              {l}
            </button>
          ))}
        </div>

        {onglet === 'connexion' && (
          <form onSubmit={seConnecter} className="space-y-3">
            <Champ label="Nom d’utilisateur">
              <input className={champ} value={nom} onChange={(e) => setNom(e.target.value)} autoComplete="username" required />
            </Champ>
            <Champ label="Mot de passe">
              <input className={champ} type="password" value={mdp} onChange={(e) => setMdp(e.target.value)} autoComplete="current-password" required />
            </Champ>
            <button className={bouton} disabled={occupe}>
              Se connecter
            </button>
            <p className="m-0 text-center">
              <button type="button" onClick={() => changer('oubli')} className="text-xs font-semibold text-sky-700 underline-offset-2 hover:underline">
                Mot de passe oublié ?
              </button>
            </p>
          </form>
        )}

        {onglet === 'inscription' && (
          <form onSubmit={sInscrire} className="space-y-3">
            <Champ label="Nom d’utilisateur (3 à 32 caractères)">
              <input className={champ} value={nom} onChange={(e) => setNom(e.target.value)} autoComplete="username" pattern="[A-Za-z0-9._\-]{3,32}" required />
            </Champ>
            <div className="grid grid-cols-2 gap-2">
              <Champ label="Mot de passe (8 min.)">
                <input className={champ} type="password" value={mdp} onChange={(e) => setMdp(e.target.value)} autoComplete="new-password" minLength={8} required />
              </Champ>
              <Champ label="Confirmation">
                <input className={champ} type="password" value={mdp2} onChange={(e) => setMdp2(e.target.value)} autoComplete="new-password" minLength={8} required />
              </Champ>
            </div>
            <p className="m-0 pt-1 text-xs font-semibold text-slate-600">Trois questions personnelles (pour changer de mot de passe)</p>
            {choix.map((c, i) => (
              <div key={i} className="space-y-1.5 rounded-2xl bg-slate-50 p-2.5 ring-1 ring-slate-200">
                <select
                  className={champ}
                  value={c.q}
                  onChange={(e) => setChoix((p) => p.map((x, k) => (k === i ? { ...x, q: e.target.value } : x)))}
                  required
                >
                  <option value="">Question {i + 1}…</option>
                  {liste
                    .filter((q) => q === c.q || !choix.some((x) => x.q === q))
                    .map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                </select>
                <input
                  className={champ}
                  placeholder="Réponse"
                  value={c.reponse}
                  onChange={(e) => setChoix((p) => p.map((x, k) => (k === i ? { ...x, reponse: e.target.value } : x)))}
                  required
                />
              </div>
            ))}
            <button className={bouton} disabled={occupe}>
              Créer le compte et payer l’abonnement · 89,99 € / mois
            </button>
            <p className="m-0 text-center text-[11px] text-slate-500">Paiement sécurisé par Stripe ; résiliable à tout moment.</p>
          </form>
        )}

        {onglet === 'oubli' && (
          <form onSubmit={oubli} className="space-y-3">
            <p className="m-0 text-sm font-semibold text-[#1f3a5f]">Mot de passe oublié</p>
            <p className="m-0 text-xs text-slate-500">Répondez à vos trois questions personnelles pour choisir un nouveau mot de passe.</p>
            <Champ label="Nom d’utilisateur">
              <input className={champ} value={nom} onChange={(e) => setNom(e.target.value)} autoComplete="username" disabled={!!mesQuestions} required />
            </Champ>
            {mesQuestions && (
              <>
                {mesQuestions.map((q, i) => (
                  <Champ key={q} label={q}>
                    <input className={champ} value={reponses[i]} onChange={(e) => setReponses((p) => p.map((x, k) => (k === i ? e.target.value : x)))} required />
                  </Champ>
                ))}
                <div className="grid grid-cols-2 gap-2">
                  <Champ label="Nouveau mot de passe">
                    <input className={champ} type="password" value={mdp} onChange={(e) => setMdp(e.target.value)} autoComplete="new-password" minLength={8} required />
                  </Champ>
                  <Champ label="Confirmation">
                    <input className={champ} type="password" value={mdp2} onChange={(e) => setMdp2(e.target.value)} autoComplete="new-password" minLength={8} required />
                  </Champ>
                </div>
              </>
            )}
            <button className={bouton} disabled={occupe}>
              {mesQuestions ? 'Changer le mot de passe' : 'Afficher mes questions'}
            </button>
            <p className="m-0 text-center">
              <button type="button" onClick={() => changer('connexion')} className="text-xs font-semibold text-sky-700 underline-offset-2 hover:underline">
                ← Retour à la connexion
              </button>
            </p>
          </form>
        )}

        {message && (
          <p role="status" className={`m-0 mt-4 rounded-xl px-3 py-2 text-sm ${message.ok ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200' : 'bg-rose-50 text-rose-800 ring-1 ring-rose-200'}`}>
            {message.texte}
          </p>
        )}
      </div>
    </div>
  );
}

/** Accès à l'app réservé aux comptes connectés (administrateur ou abonnement actif). */
export function AccesProtege({ children }: { children: ReactNode }) {
  const [etat, setEtat] = useState<'verif' | 'non' | 'oui'>('verif');
  useEffect(() => {
    auth
      .moi()
      .then(() => {
        setEtat('oui');
        if (new URLSearchParams(window.location.search).get('abonnement') === 'ok') window.history.replaceState(null, '', window.location.pathname);
      })
      .catch(() => setEtat('non'));
  }, []);
  if (etat === 'verif') return <div className="grid min-h-[100dvh] place-items-center bg-[#1f3a5f] text-sm text-sky-100">Vérification de la connexion…</div>;
  if (etat === 'non') return <Connexion onConnecte={() => setEtat('oui')} />;
  return <>{children}</>;
}
