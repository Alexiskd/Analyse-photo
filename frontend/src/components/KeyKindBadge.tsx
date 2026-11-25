import type { DenseProfile } from '../types';

export interface KeyKindInfo {
  kind: 'taillee' | 'ebauche';
  creux: number;
  /** Confiance du perceptron « taille » de cleservia dans ce type (%), si connue. */
  confidence?: number;
}

/** Type de clé d'après le profil dense : taillée dès qu'au moins un creux est détecté, sinon ébauche. */
export const keyKindOf = (dense: DenseProfile): KeyKindInfo => ({ kind: dense.creux.length >= 1 ? 'taillee' : 'ebauche', creux: dense.creux.length });

/** Pastille affichée sur la photo : « Clé taillée · n creux » (vert) ou « Ébauche · aucun creux » (ambre). */
export function KeyKindBadge({ info }: { info: KeyKindInfo }) {
  const cut = info.kind === 'taillee';
  return (
    <div
      className={`pointer-events-none absolute left-1/2 top-2 z-[4] flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold shadow-lg ring-1 backdrop-blur ${
        cut ? 'bg-emerald-500/90 text-white ring-emerald-300/60' : 'bg-amber-400/95 text-amber-950 ring-amber-200/70'
      }`}
      title={info.confidence !== undefined ? `Modèle cleservia : ${info.confidence} % d'accord` : undefined}
    >
      <span className={`h-2 w-2 rounded-full ${cut ? 'bg-white' : 'bg-amber-900'}`} />
      {cut ? `Clé taillée · ${info.creux} creux` : 'Ébauche · aucun creux'}
      {info.confidence !== undefined && <span className="font-normal opacity-80">· {info.confidence} %</span>}
    </div>
  );
}
