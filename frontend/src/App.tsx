import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { Ebauche, Session } from '../../shared/types';
import { api } from './api';
import { Connexion } from './auth/Connexion';
import { CataloguePage } from './catalogue/CataloguePage';
import { RapportPage } from './rapport/RapportPage';
import { ScanPage } from './scan/ScanPage';

type Page = 'scan' | 'rapport' | 'catalogue';
const PAGES: Array<[Page, string]> = [['scan', 'Scan'], ['rapport', 'Rapport'], ['catalogue', 'Catalogue']];

export function App(): ReactElement | null {
  /** undefined : session en cours de vérification ; null : pas connecté. */
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [page, setPage] = useState<Page>('scan');
  const [catalogue, setCatalogue] = useState<Ebauche[]>([]);

  useEffect(() => {
    api.moi().then(setSession).catch(() => setSession(null));
  }, []);
  useEffect(() => {
    if (session) api.catalogue().then(setCatalogue).catch(() => undefined);
  }, [session]);

  const surModif = useCallback((e: Ebauche) => {
    setCatalogue((c) => (c.some((x) => x.reference === e.reference) ? c.map((x) => (x.reference === e.reference ? e : x)) : [...c, e].sort((a, b) => a.reference.localeCompare(b.reference))));
  }, []);

  if (session === undefined) return null;
  if (!session) return <Connexion surConnexion={setSession} />;

  return (
    <div className="app">
      <header className="entete">
        <img src="/logo.webp" alt="" width={28} height={28} />
        <strong>Cléservia Scan</strong>
        <nav>
          {PAGES.map(([p, nom]) => (
            <button key={p} className={page === p ? 'onglet onglet-actif' : 'onglet'} onClick={() => setPage(p)}>{nom}</button>
          ))}
        </nav>
        <span className="compte">{session.nom}</span>
        <button className="lien" onClick={() => void api.deconnexion().finally(() => setSession(null))}>Déconnexion</button>
      </header>
      {/* Le scan reste monté quand on change de page : la photo en cours n'est pas perdue. */}
      <main hidden={page !== 'scan'}><ScanPage catalogue={catalogue} /></main>
      {page === 'rapport' && <main><RapportPage /></main>}
      {page === 'catalogue' && <main><CataloguePage catalogue={catalogue} surModif={surModif} /></main>}
    </div>
  );
}
