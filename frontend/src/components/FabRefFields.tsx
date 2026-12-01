import { useEffect, useRef, useState } from 'react';
import * as api from '../lib/api';

/**
 * Fabricant et référence de la clé, saisis dans l'échelle (deux champs, enregistrés à la validation ou en quittant le
 * champ) : le scan est rattaché à la référence dans cleservia, avec tous les scans de la même référence, quelle que soit
 * la façon de l'écrire (majuscules, espaces, tirets, faute de frappe).
 */
export function FabRefFields({ imageId, onInfo }: { imageId: string; onInfo: (s: string) => void }) {
  const [fabricant, setFabricant] = useState('');
  const [reference, setReference] = useState('');
  const [lien, setLien] = useState<api.FabRef | null>(null);
  const [etat, setEtat] = useState<{ busy?: boolean; erreur?: string; note?: string }>({});
  /** Dernière saisie enregistrée (évite de renvoyer la même). */
  const envoye = useRef('');

  useEffect(() => {
    let annule = false;
    setFabricant('');
    setReference('');
    setLien(null);
    setEtat({});
    envoye.current = '';
    api
      .fabRefDuScan(imageId)
      .then(({ reference: r }) => {
        if (annule || !r) return;
        setLien(r);
        setFabricant(r.fabricant);
        setReference(r.reference);
        envoye.current = `${r.fabricant}|${r.reference}`;
      })
      .catch(() => undefined);
    return () => {
      annule = true;
    };
  }, [imageId]);

  const enregistrer = () => {
    const f = fabricant.trim(), r = reference.trim();
    if (!r || `${f}|${r}` === envoye.current) return;
    envoye.current = `${f}|${r}`;
    setEtat({ busy: true });
    api.noterAction(imageId, 'fabricant-reference', { fabricant: f, reference: r });
    api
      .associerFabRef(imageId, f, r)
      .then((res) => {
        setLien(res);
        // Noms enregistrés (première saisie de la référence) affichés à la place de la saisie.
        setFabricant(res.fabricant);
        setReference(res.reference);
        envoye.current = `${res.fabricant}|${res.reference}`;
        const autres = res.scans - 1;
        const note =
          res.maniere === 'faute-de-frappe'
            ? `« ${[f, r].filter(Boolean).join(' ')} » reconnu comme ${[res.fabricant, res.reference].filter(Boolean).join(' ')}.`
            : res.maniere === 'sans-fabricant'
              ? `Fabricant retrouvé : ${res.fabricant}.`
              : res.maniere === 'nouvelle'
                ? 'Nouvelle référence enregistrée.'
                : undefined;
        setEtat({ note });
        onInfo(
          `Scan rattaché à ${[res.fabricant, res.reference].filter(Boolean).join(' · ')}` +
            (autres > 0 ? `, avec ${autres} autre${autres > 1 ? 's' : ''} scan${autres > 1 ? 's' : ''} de cette référence.` : '.'),
        );
      })
      .catch((e: Error) => {
        envoye.current = '';
        setEtat({ erreur: e.message });
      });
  };
  const touche = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
  };
  const champ = 'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-200';

  return (
    <div className="border-b border-slate-200 px-4 py-2.5 text-sm">
      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Fabricant et référence</div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-0.5 block text-[11px] text-slate-500">Fabricant</span>
          <input className={champ} value={fabricant} onChange={(e) => setFabricant(e.target.value)} onBlur={enregistrer} onKeyDown={touche} placeholder="Silca, JMA…" maxLength={60} autoComplete="off" />
        </label>
        <label className="block">
          <span className="mb-0.5 block text-[11px] text-slate-500">Référence</span>
          <input className={champ} value={reference} onChange={(e) => setReference(e.target.value)} onBlur={enregistrer} onKeyDown={touche} placeholder="CA2, UL050…" maxLength={40} autoComplete="off" />
        </label>
      </div>
      <div className="mt-1 min-h-4 text-xs">
        {etat.busy ? (
          <span className="text-slate-500">Enregistrement…</span>
        ) : etat.erreur ? (
          <span className="text-rose-700">Non enregistré : {etat.erreur}</span>
        ) : lien ? (
          <span className="text-slate-600">
            {etat.note && <>{etat.note} </>}
            {lien.scans} scan{lien.scans > 1 ? 's' : ''} de cette référence dans la base.
          </span>
        ) : (
          <span className="text-slate-400">Validez avec Entrée : le scan rejoint les autres scans de la même référence.</span>
        )}
      </div>
    </div>
  );
}
