import { useState } from 'react';
import type { ControleGeometrie, ElementCle } from '../lib/controle';

const NOMS: Record<ElementCle, string> = { tete: 'Tête', lame: 'Lame', butee: 'Butée' };

/**
 * Contrôle géométrique affiché sur la photo : les résultats restent visibles ; en cas d'erreur, pastille rouge avec
 * les éléments de la clé mal détectés (tête, lame, butée) et, au clic, le détail de chaque règle.
 */
export function ControleBadge({ controle }: { controle: ControleGeometrie }) {
  const [ouvert, setOuvert] = useState(false);
  if (controle.ok)
    return (
      <div className="pointer-events-none absolute left-3 top-2 z-[4] rounded-full bg-emerald-500/90 px-3 py-1 text-xs font-semibold text-white shadow-lg ring-1 ring-emerald-300/60">
        ✓ Géométrie cohérente
      </div>
    );
  return (
    <div className="absolute left-3 top-2 z-[4] max-w-[min(360px,80vw)]">
      <button
        type="button"
        onClick={() => setOuvert(!ouvert)}
        className="rounded-full bg-rose-600/95 px-3 py-1 text-xs font-semibold text-white shadow-lg ring-1 ring-rose-300/60"
        title="Résultats affichés quand même ; cliquer pour le détail"
      >
        ⚠ Mal détecté : {controle.elements.map((e) => NOMS[e]).join(', ')} {ouvert ? '▴' : '▾'}
      </button>
      {ouvert && (
        <ul className="m-0 mt-1.5 list-none space-y-1 rounded-xl bg-white/95 p-2.5 text-[11px] text-slate-700 shadow-xl ring-1 ring-black/10">
          {controle.erreurs.map((e, i) => (
            <li key={i}>
              <b className="text-rose-700">{NOMS[e.element]}</b> — {e.regle} : {e.ecart.toLocaleString('fr-FR')}
              {e.unite} (tolérance {e.tolerance.toLocaleString('fr-FR')}
              {e.unite})
            </li>
          ))}
          <li className="pt-1 text-slate-500">Résultats affichés quand même. Replacez l’élément à la main, ou relancez avec « Tête » / « Orientation ».</li>
        </ul>
      )}
    </div>
  );
}
