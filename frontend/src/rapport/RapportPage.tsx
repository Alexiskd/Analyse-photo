/** Rapport des scans : tous les scans de la base, filtre par référence, export CSV des profondeurs en mm. */
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { LIBELLE_TYPE } from '../../../shared/mesure/type-cle';
import type { LigneRapport } from '../../../shared/types';
import { api, nombreFr } from '../api';

const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

export function RapportPage(): ReactElement {
  const [lignes, setLignes] = useState<LigneRapport[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [groupe, setGroupe] = useState('');

  useEffect(() => {
    api.rapport().then(setLignes).catch((e: Error) => setErreur(e.message));
  }, []);

  const groupes = useMemo(() => {
    const vus = new Map<string, string>();
    for (const l of lignes ?? []) if (l.groupe && l.reference) vus.set(l.groupe, `${l.fabricant ? `${l.fabricant} ` : ''}${l.reference}`);
    return [...vus].sort((a, b) => a[1].localeCompare(b[1]));
  }, [lignes]);
  const visibles = (lignes ?? []).filter((l) => !groupe || l.groupe === groupe);

  return (
    <div className="page-liste">
      <div className="barre">
        <label className="champ">
          <span>Référence</span>
          <select value={groupe} onChange={(e) => setGroupe(e.target.value)}>
            <option value="">Toutes</option>
            {groupes.map(([cle, nom]) => (
              <option key={cle} value={cle}>{nom}</option>
            ))}
          </select>
        </label>
        <a className="bouton" href={api.lienCsv(groupe)} download>Exporter CSV</a>
        <a className="bouton" href={api.lienExport} download>Tout télécharger</a>
        <span className="compte">{lignes ? `${visibles.length} scan${visibles.length > 1 ? 's' : ''}` : ''}</span>
      </div>
      {erreur && <p className="erreur" role="alert">{erreur}</p>}
      <div className="tableau">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Fabricant</th>
              <th>Référence</th>
              <th>Type</th>
              <th>Profondeurs (mm)</th>
              <th>État</th>
              <th>Photo</th>
            </tr>
          </thead>
          <tbody>
            {visibles.map((l) => (
              <tr key={l.id}>
                <td className="chiffres">{date.format(new Date(l.date))}</td>
                <td>{l.fabricant ?? '—'}</td>
                <td className="chiffres">{l.reference ?? '—'}</td>
                <td>{l.type ? LIBELLE_TYPE[l.type] : '—'}</td>
                <td className="chiffres">
                  {(['haut', 'bas'] as const)
                    .map((p) => l.creux.filter((c) => c.profil === p))
                    .filter((c) => c.length)
                    .map((c, i) => (
                      <div key={i}>{c.map((x) => (x.profondeurMm === null ? '—' : nombreFr(x.profondeurMm))).join('  ')}</div>
                    ))}
                  {l.creux.length === 0 && '—'}
                </td>
                <td>{l.ancien ? 'Ancienne version' : l.valide ? 'Validé' : 'Non validé'}</td>
                <td>{l.image ? <a className="lien" href={api.lienImage(l.id)} target="_blank" rel="noreferrer">Voir</a> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {lignes && visibles.length === 0 && <p className="vide">Aucun scan.</p>}
        {!lignes && !erreur && <p className="vide">Chargement…</p>}
      </div>
    </div>
  );
}
