import { ETAPES, type EtapesEtat, avancement } from '../lib/etapes';

/**
 * Chargement : chaque outil utilisé est affiché, celui qui travaille est nommé en tête, les suivants attendent, les
 * terminés sont cochés avec ce qu'ils ont trouvé. Carte posée dans le coin de la visionneuse (la photo reste visible) ;
 * sur smartphone, une seule ligne (étape en cours + avancement).
 */
export function LoadingSteps({ etapes, compact, attente }: { etapes: EtapesEtat; compact?: boolean; /** Message d'attente (nouvel essai en cours). */ attente?: string | null }) {
  const { courante, finies, total } = avancement(etapes);
  const pct = Math.round((finies / total) * 100);
  const titre = courante ? `${courante.label}…` : 'Analyse de la clé…';
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute left-2 top-2 z-[6] w-[min(330px,calc(100%-16px))] rounded-2xl bg-slate-900/85 p-3 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur md:left-3 md:top-3"
    >
      <div className="flex items-center gap-2.5">
        <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/25 border-t-sky-400" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{titre}</div>
          {courante && <div className="truncate text-[11px] text-slate-300">{attente ?? courante.outil}</div>}
        </div>
        <span className="shrink-0 text-xs tabular-nums text-slate-300">
          {finies}/{total}
        </span>
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/15">
        <div className="h-full rounded-full bg-sky-400 transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </div>
      {!compact && (
        <ol className="m-0 mt-2.5 list-none space-y-1 p-0">
          {ETAPES.map((e) => {
            const s = etapes[e.id];
            const on = s.etat === 'encours';
            return (
              <li key={e.id} className={`flex items-center gap-2 text-xs ${s.etat === 'attente' ? 'text-slate-400' : 'text-slate-100'}`}>
                <span
                  className={`grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-bold ${
                    s.etat === 'ok'
                      ? 'bg-emerald-500 text-white'
                      : s.etat === 'erreur'
                        ? 'bg-red-500 text-white'
                        : s.etat === 'saute'
                          ? 'bg-slate-600 text-slate-300'
                          : on
                            ? 'bg-sky-500/30 ring-1 ring-sky-400'
                            : 'ring-1 ring-slate-500'
                  }`}
                >
                  {s.etat === 'ok' ? '✓' : s.etat === 'erreur' ? '!' : s.etat === 'saute' ? '–' : on ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-300" /> : ''}
                </span>
                <span className={`flex-1 truncate ${on ? 'font-semibold' : ''}`}>{e.label}</span>
                {s.note && <span className="shrink-0 text-[11px] text-slate-300">{s.note}</span>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
