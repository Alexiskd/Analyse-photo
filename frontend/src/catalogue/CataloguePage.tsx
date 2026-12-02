/** Catalogue d'ébauches : les références et les gabarits Silca, consultables et modifiables (dimensions, nombre de creux). */
import { useMemo, useState, type ReactElement } from 'react';
import { normReference } from '../../../shared/reference';
import type { Ebauche, EbaucheModif } from '../../../shared/types';
import { api, lireNombre, nombreFr } from '../api';

interface Props {
  catalogue: readonly Ebauche[];
  surModif: (e: Ebauche) => void;
}

/** Cellule modifiable : la valeur part au serveur en quittant le champ si elle a changé. */
function Cellule({ valeur, decimales, surValeur }: { valeur: number | null; decimales: number; surValeur: (v: number | null) => void }): ReactElement {
  const affichee = valeur === null ? '' : nombreFr(valeur, decimales);
  const [texte, setTexte] = useState<string | null>(null);
  return (
    <input
      className="chiffres cellule"
      inputMode="decimal"
      value={texte ?? affichee}
      placeholder="—"
      onChange={(e) => setTexte(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      onBlur={() => {
        if (texte !== null && texte !== affichee) surValeur(texte.trim() === '0' ? 0 : lireNombre(texte));
        setTexte(null);
      }}
    />
  );
}

export function CataloguePage({ catalogue, surModif }: Props): ReactElement {
  const [filtre, setFiltre] = useState('');
  const [nouvelle, setNouvelle] = useState('');
  const [erreur, setErreur] = useState('');
  const lignes = useMemo(() => {
    const f = normReference(filtre);
    return f ? catalogue.filter((e) => normReference(`${e.libelle}${e.fabricant ?? ''}`).includes(f)) : catalogue;
  }, [catalogue, filtre]);

  const modifier = async (reference: string, modif: EbaucheModif) => {
    setErreur('');
    try {
      surModif(await api.modifierEbauche(reference, modif));
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Modification refusée.');
    }
  };

  return (
    <div className="page-liste">
      <div className="barre">
        <label className="champ">
          <span>Rechercher</span>
          <input value={filtre} placeholder="CA2, Silca…" onChange={(e) => setFiltre(e.target.value)} />
        </label>
        <form
          className="ajout"
          onSubmit={(e) => {
            e.preventDefault();
            if (normReference(nouvelle)) void modifier(nouvelle, {}).then(() => setNouvelle(''));
          }}
        >
          <label className="champ">
            <span>Nouvelle référence</span>
            <input value={nouvelle} placeholder="CA2" onChange={(e) => setNouvelle(e.target.value)} />
          </label>
          <button className="bouton" disabled={!normReference(nouvelle)}>Ajouter</button>
        </form>
        <span className="compte">{lignes.length} référence{lignes.length > 1 ? 's' : ''}</span>
      </div>
      {erreur && <p className="erreur" role="alert">{erreur}</p>}
      <div className="tableau">
        <table>
          <thead>
            <tr>
              <th>Référence</th>
              <th>Fabricant</th>
              <th className="droite">X cran → pointe (mm)</th>
              <th className="droite">Y hauteur de lame (mm)</th>
              <th className="droite">Creux</th>
              <th>Gabarit Silca</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map((e) => (
              <tr key={e.reference}>
                <td className="chiffres">{e.libelle}</td>
                <td>
                  <input className="cellule cellule-texte" defaultValue={e.fabricant ?? ''} placeholder="—" onBlur={(ev) => ev.target.value.trim() !== (e.fabricant ?? '') && void modifier(e.reference, { fabricant: ev.target.value.trim() || null })} />
                </td>
                <td className="droite"><Cellule valeur={e.xMm} decimales={2} surValeur={(v) => void modifier(e.reference, { xMm: v })} /></td>
                <td className="droite"><Cellule valeur={e.yMm} decimales={2} surValeur={(v) => void modifier(e.reference, { yMm: v })} /></td>
                <td className="droite"><Cellule valeur={e.creux} decimales={0} surValeur={(v) => void modifier(e.reference, { creux: v })} /></td>
                <td>{e.gabarit ? 'Oui' : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {lignes.length === 0 && <p className="vide">Aucune référence.</p>}
      </div>
    </div>
  );
}
