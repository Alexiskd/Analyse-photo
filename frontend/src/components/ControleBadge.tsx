import { useState } from 'react';
import type { ControleGeometrie, ElementCle } from '../lib/controle';

const NOMS: Record<ElementCle, string> = { tete: 'Tête', lame: 'Lame', butee: 'Butée' };

/** Avis possibles sur les outils sans poignée à glisser (envoyés à cleservia, qui affine l'outil). */
export interface AvisOutils {
  reperage: 'ok' | 'fond' | 'rogne';
  ombre: 'ok' | 'ombre' | 'rogne';
}
const AVIS: { [K in keyof AvisOutils]: { titre: string; choix: Array<[AvisOutils[K], string]> } } = {
  reperage: { titre: 'Repérage', choix: [['ok', 'Juste'], ['fond', 'Fond pris'], ['rogne', 'Clé rognée']] },
  ombre: { titre: 'Ombre', choix: [['ok', 'Juste'], ['ombre', 'Ombre restée'], ['rogne', 'Clé rognée']] },
};

/**
 * Contrôle géométrique affiché sur la photo : les résultats restent visibles ; en cas d'erreur, pastille rouge avec
 * les éléments de la clé mal détectés (tête, lame, butée) et, au clic, le détail de chaque règle. Le panneau sert aussi
 * à corriger les outils sans poignée (repérage, ombre) ; les autres se replacent à la main sur la photo.
 */
export function ControleBadge({ controle, onAvis }: { controle: ControleGeometrie; onAvis?: <K extends keyof AvisOutils>(outil: K, v: AvisOutils[K]) => void }) {
  const [ouvert, setOuvert] = useState(false);
  const [choisi, setChoisi] = useState<Partial<AvisOutils>>({});
  const avis = <K extends keyof AvisOutils>(outil: K, v: AvisOutils[K]) => {
    setChoisi((c) => ({ ...c, [outil]: v }));
    onAvis?.(outil, v);
  };
  return (
    <div className="absolute left-3 top-2 z-[4] max-w-[min(380px,82vw)]">
      <button
        type="button"
        onClick={() => setOuvert(!ouvert)}
        className={`rounded-full px-3 py-1 text-xs font-semibold text-white shadow-lg ring-1 ${controle.ok ? 'bg-emerald-500/90 ring-emerald-300/60' : 'bg-rose-600/95 ring-rose-300/60'}`}
        title={controle.ok ? 'Cliquer pour corriger ou affiner les outils' : 'Résultats affichés quand même ; cliquer pour le détail'}
      >
        {controle.ok ? '✓ Géométrie cohérente' : `⚠ Mal détecté : ${controle.elements.map((e) => NOMS[e]).join(', ')}`} {ouvert ? '▴' : '▾'}
      </button>
      {ouvert && (
        <div className="mt-1.5 space-y-2 rounded-xl bg-white/95 p-2.5 text-[11px] text-slate-700 shadow-xl ring-1 ring-black/10">
          {!controle.ok && (
            <ul className="m-0 list-none space-y-1 p-0">
              {controle.erreurs.map((e, i) => (
                <li key={i}>
                  <b className="text-rose-700">{NOMS[e.element]}</b> — {e.regle} : {e.ecart.toLocaleString('fr-FR')}
                  {e.unite} (tolérance {e.tolerance.toLocaleString('fr-FR')}
                  {e.unite})
                </li>
              ))}
            </ul>
          )}
          {onAvis && (
            <div className="space-y-1.5 border-t border-slate-200 pt-2 first:border-0 first:pt-0">
              {(Object.keys(AVIS) as Array<keyof AvisOutils>).map((outil) => (
                <div key={outil} className="flex items-center gap-1.5">
                  <span className="w-16 shrink-0 font-semibold text-slate-600">{AVIS[outil].titre}</span>
                  {AVIS[outil].choix.map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => avis(outil, v as never)}
                      className={`rounded-full px-2 py-0.5 ring-1 transition ${choisi[outil] === v ? 'bg-slate-800 text-white ring-slate-800' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-100'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
          <p className="m-0 text-slate-500">
            Tête : glissez « Haut tête » ou « Bas tête » (l’axe X suit), réorientez à la boussole ; butée, pointe, barres et repères se glissent aussi. Chaque
            correction affine l’outil dans cleservia ; « Valider » confirme le reste.
          </p>
        </div>
      )}
    </div>
  );
}
