/** Panneau de résultats, minimaliste : la liste des creux et leur profondeur en mm. Une page par profil en double profil. */
import type { ReactElement } from 'react';
import { LIBELLE_TYPE } from '../../../shared/mesure/type-cle';
import type { CreuxMesure, Profil, TypeCle } from '../../../shared/types';
import { nombreFr } from '../api';
import type { Scan } from './useScan';

interface Props {
  scan: Scan | null;
  mesures: CreuxMesure[];
  type: TypeCle | null;
  /** Profil affiché (double profil : une page par profil). */
  profil: Profil;
  surProfil: (p: Profil) => void;
}

const SAUVEGARDE: Record<Scan['sauvegarde'], string> = { aucune: '', 'en-cours': 'Enregistrement…', faite: 'Enregistré', echec: 'Non enregistré' };

export function PanneauResultats({ scan, mesures, type, profil, surProfil }: Props): ReactElement {
  const double = !!scan?.pret?.placement.doubleProfil;
  const lignes = mesures.filter((m) => m.profil === profil);
  const sansEchelle = lignes.some((m) => m.profondeurMm === null);

  return (
    <aside className="panneau" aria-label="Résultats">
      <header className="panneau-tete">
        <h2>Creux</h2>
        {type && <span className={`pastille pastille-${type}`}>{LIBELLE_TYPE[type]}</span>}
      </header>

      {double && (
        <div className="pages" role="tablist">
          {(['haut', 'bas'] as const).map((p) => (
            <button key={p} role="tab" aria-selected={profil === p} className={profil === p ? 'page page-active' : 'page'} onClick={() => surProfil(p)}>
              Profil {p}
            </button>
          ))}
        </div>
      )}

      {!scan?.pret ? (
        <p className="vide">{scan?.etat === 'analyse' ? 'Analyse de la photo…' : 'Importe une photo de clé pour commencer.'}</p>
      ) : lignes.length === 0 ? (
        <p className="vide">Aucun creux sur ce profil.</p>
      ) : (
        <ol className="creux">
          {lignes.map((m) => (
            <li key={m.rang}>
              <span className="rang">{m.rang}</span>
              <span className="valeur">{m.profondeurMm === null ? '—' : nombreFr(m.profondeurMm)}</span>
              <span className="unite">mm</span>
            </li>
          ))}
        </ol>
      )}

      {scan?.pret && sansEchelle && <p className="note">Choisis une référence ou saisis X et Y pour obtenir les millimètres.</p>}
      {scan?.estimation && <p className="note">Échelle estimée d’après {scan.estimation} : à confirmer.</p>}

      {scan?.pret && (
        <footer className="panneau-pied">
          <span className={scan.sauvegarde === 'echec' ? 'etat etat-echec' : 'etat'}>{scan.valide && scan.sauvegarde === 'faite' ? 'Validé' : SAUVEGARDE[scan.sauvegarde]}</span>
        </footer>
      )}
    </aside>
  );
}
