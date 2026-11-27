import type { ErreurLisible } from '../lib/erreurs';

/**
 * Erreur lisible : ce qui a échoué, pourquoi, quoi faire ; bouton « Réessayer » quand un nouvel essai peut réussir ;
 * détail technique replié (à transmettre si l'erreur revient).
 */
export function ErrorPanel({ erreur, onRetry, onClose }: { erreur: ErreurLisible; onRetry?: () => void; onClose: () => void }) {
  return (
    <div role="alert" className="mx-2 mb-2 rounded-2xl border-l-4 border-red-500 bg-red-50 p-3 text-sm text-red-950 shadow-sm ring-1 ring-red-200 md:mx-3">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-red-500 text-xs font-bold text-white">!</span>
        <div className="min-w-0 flex-1">
          {erreur.etape && <div className="text-[11px] font-semibold uppercase tracking-wide text-red-700">Étape : {erreur.etape}</div>}
          <div className="font-bold">{erreur.titre}</div>
          <p className="m-0 mt-0.5 text-red-900">{erreur.cause}</p>
          <p className="m-0 mt-1">
            <b>Que faire :</b> {erreur.action}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {onRetry && erreur.reessayable && (
              <button onClick={onRetry} className="rounded-full bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 active:scale-[0.97]">
                Réessayer
              </button>
            )}
            <button onClick={onClose} className="rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-red-900 ring-1 ring-red-200 hover:bg-red-100 active:scale-[0.97]">
              Fermer
            </button>
            <details className="min-w-0 flex-1 text-xs text-red-800">
              <summary className="cursor-pointer select-none">Détail technique</summary>
              <code className="mt-1 block break-all rounded-lg bg-white/70 p-2 font-mono text-[11px]">{erreur.detail}</code>
            </details>
          </div>
        </div>
      </div>
    </div>
  );
}
