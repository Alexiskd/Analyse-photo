/** Page du scan : la photo au centre, le panneau de résultats à droite (en dessous sur smartphone). */
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type ReactElement } from 'react';
import type { Ebauche, Profil } from '../../../shared/types';
import { lireNombre, nombreFr } from '../api';
import { PanneauResultats } from './PanneauResultats';
import { Visionneuse } from './Visionneuse';
import { useScan } from './useScan';

/** Champ de cote en mm : on tape librement, la valeur est prise en quittant le champ ou sur Entrée. */
function ChampCote({ libelle, valeur, saisie, surSaisie }: { libelle: string; valeur: number | null; saisie: boolean; surSaisie: (mm: number | null) => void }): ReactElement {
  const [texte, setTexte] = useState('');
  useEffect(() => setTexte(valeur === null ? '' : nombreFr(valeur)), [valeur]);
  const prendre = () => {
    const mm = lireNombre(texte);
    if (mm !== valeur) surSaisie(mm);
  };
  return (
    <label className="champ champ-court">
      <span>{libelle}</span>
      <input className={saisie ? 'chiffres fige' : 'chiffres'} inputMode="decimal" placeholder="mm" value={texte} title={saisie ? 'Valeur saisie : figée' : undefined} onChange={(e) => setTexte(e.target.value)} onBlur={prendre} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    </label>
  );
}

export function ScanPage({ catalogue }: { catalogue: readonly Ebauche[] }): ReactElement {
  const s = useScan(catalogue);
  const { scan } = s;
  const [avances, setAvances] = useState(false);
  const importer = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const pret = scan?.pret;
  // Profil sur lequel agissent les boutons + et − : celui de la page de résultats affichée.
  const [page, setPage] = useState<Profil>('haut');
  const profil: Profil = pret?.placement.doubleProfil ? page : 'haut';

  const choisir = (e: ChangeEvent<HTMLInputElement>) => {
    const fichier = e.target.files?.[0];
    if (fichier) s.charger(fichier);
    e.target.value = '';
  };
  const deposer = (e: DragEvent) => {
    e.preventDefault();
    const fichier = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'));
    if (fichier) s.charger(fichier);
  };

  return (
    <div className="scan">
      <section className="atelier">
        <div className="barre">
          <input ref={importer} type="file" accept="image/*" hidden onChange={choisir} />
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={choisir} />
          <button className="bouton" onClick={() => importer.current?.click()}>Importer</button>
          <button className="bouton" onClick={() => camera.current?.click()}>Caméra</button>

          <label className="champ">
            <span>Fabricant</span>
            <input value={scan?.fabricant ?? ''} disabled={!scan} placeholder="Silca" onChange={(e) => s.definirReference(e.target.value, scan?.reference ?? '')} />
          </label>
          <label className="champ">
            <span>Référence</span>
            <input list="references" value={scan?.reference ?? ''} disabled={!scan} placeholder="CA2" onChange={(e) => s.definirReference(scan?.fabricant ?? '', e.target.value)} />
            <datalist id="references">
              {catalogue.map((c) => (
                <option key={c.reference} value={c.libelle} />
              ))}
            </datalist>
          </label>
          <ChampCote libelle="X" valeur={scan?.echelle.xMm ?? null} saisie={scan?.echelle.sourceX === 'saisie'} surSaisie={(mm) => s.saisirCote('x', mm)} />
          <ChampCote libelle="Y" valeur={scan?.echelle.yMm ?? null} saisie={scan?.echelle.sourceY === 'saisie'} surSaisie={(mm) => s.saisirCote('y', mm)} />

          <div className="champ champ-compteur">
            <span>Creux</span>
            <div className="compteur">
              <button className="bouton bouton-carre" disabled={!pret} aria-label="Retirer un repère" onClick={() => s.retirerCreux(profil)}>−</button>
              <input
                className="chiffres"
                inputMode="numeric"
                placeholder="auto"
                disabled={!pret}
                value={scan?.nombre ?? ''}
                aria-label="Nombre de creux"
                onChange={(e) => {
                  const n = e.target.value.trim() === '' ? null : Number(e.target.value);
                  if (n === null || (Number.isInteger(n) && n >= 0 && n <= 20)) s.definirNombre(n);
                }}
              />
              <button className="bouton bouton-carre" disabled={!pret} aria-label="Ajouter un repère" onClick={() => s.ajouterCreux(profil)}>+</button>
            </div>
          </div>

          <label className="interrupteur">
            <input type="checkbox" disabled={!pret} checked={!!pret?.placement.doubleProfil} onChange={s.basculerDoubleProfil} />
            <span>Double profil</span>
          </label>
          <label className="interrupteur">
            <input type="checkbox" checked={avances} onChange={(e) => setAvances(e.target.checked)} />
            <span>Afficher les repères avancés</span>
          </label>

          <button className="bouton bouton-accent" disabled={!pret || scan?.sauvegarde === 'en-cours'} onClick={s.valider}>Valider</button>
        </div>

        <div className={scan ? 'photo' : 'photo photo-vide'} onDragOver={(e) => e.preventDefault()} onDrop={deposer}>
          {!scan && (
            <button className="depot" onClick={() => importer.current?.click()}>
              <strong>Photo d’une clé plate</strong>
              <span>Importer, glisser ici ou prendre en photo. La clé seule, à plat, sur un fond uni.</span>
            </button>
          )}
          {scan && !pret && (
            <div className="attente">
              <img src={scan.apercu} alt="Photo importée" />
              {scan.etat === 'analyse' && <p className="bandeau">Analyse en cours…</p>}
              {scan.etat === 'erreur' && <p className="bandeau bandeau-erreur">{scan.erreur}</p>}
            </div>
          )}
          {scan && pret && <Visionneuse pret={pret} echelle={scan.echelle} mesures={s.mesures} avances={avances} actions={s} />}
        </div>
      </section>

      <PanneauResultats scan={scan} mesures={s.mesures} type={s.type} profil={profil} surProfil={setPage} />
    </div>
  );
}
