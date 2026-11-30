import { useEffect, useState } from 'react';
import { AntiOcrText } from './AntiOcr';
import type { Annotation, DenseProfile, Point } from '../types';

interface Props {
  /** Repères de creux affichés sur la photo (même indice que depths). */
  annotations: Annotation[];
  /** Écart fond du creux → bas plat (ou bord opposé en double profil), en mm ; null tant qu'il n'y a pas d'échelle. */
  depths: Array<number | null> | null;
  dense: DenseProfile | null;
  double: boolean;
  selected: Set<number>;
  onSelect: (s: Set<number>) => void;
  /** Échelle estimée posée automatiquement : incertitude affichée en pastille. */
  estimeePct?: number | null;
  onButeeAdjust?: (dir: 1 | -1) => void;
}

const fr = (v: number) => v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const d2 = (a: Point, b: Point) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/**
 * Repères de profondeur, version épurée : pour chaque creux, l'écart entre son fond et le bas plat de la clé
 * (ou le bord opposé en double profil). Double profil : une page par profil, même présentation.
 */
export function DepthPanel({ annotations, depths, dense, double, selected, onSelect, estimeePct, onButeeAdjust }: Props) {
  const [page, setPage] = useState<'haut' | 'bas'>('haut');
  useEffect(() => {
    if (!double) setPage('haut');
  }, [double]);

  // Profil de chaque repère : celui du creux dont le fond est le plus proche du haut ou du bas du repère.
  const creux = dense?.creux ?? [];
  const profilOf = (a: Annotation): 'haut' | 'bas' => {
    if (!double || !creux.length) return 'haut';
    let best = creux[0];
    let bd = Infinity;
    for (const c of creux) {
      const d = Math.min(d2(c.bottom, a[0]), d2(c.bottom, a[1]));
      if (d < bd) (bd = d), (best = c);
    }
    return best.profil === 'bas' ? 'bas' : 'haut';
  };
  const rows = annotations.map((a, i) => ({ i, profil: profilOf(a), v: depths ? (depths[i] ?? null) : null }));
  const nb = { haut: rows.filter((r) => r.profil === 'haut').length, bas: rows.filter((r) => r.profil === 'bas').length };
  const shown = rows.filter((r) => r.profil === page);
  const max = Math.max(0.001, ...shown.map((r) => r.v ?? 0));
  const toggle = (i: number) => {
    const next = new Set(selected);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    onSelect(next);
  };
  const cible = double ? 'bord opposé' : 'bas plat';

  return (
    <div className="flex flex-col gap-3 p-3">
      {double && (
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          {(['haut', 'bas'] as const).map((p) => (
            <button
              key={p}
              onClick={() => setPage(p)}
              className={`rounded-lg py-1.5 text-xs font-semibold transition ${page === p ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              Profil {p} <span className="font-normal text-slate-400">· {nb[p]}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2 text-[11px] text-slate-500">
        <span className="font-semibold uppercase tracking-wide">Fond du creux → {cible}</span>
        {estimeePct != null && <span className="ml-auto rounded-full bg-sky-50 px-2 py-0.5 font-semibold text-sky-700 ring-1 ring-sky-100">estimé ± {estimeePct} %</span>}
      </div>

      {shown.length ? (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {shown.map((r, k) => (
            <li key={r.i}>
              <button
                onClick={() => toggle(r.i)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ring-1 transition ${selected.has(r.i) ? 'bg-amber-50 ring-amber-300' : 'bg-white ring-slate-200 hover:bg-slate-50'}`}
              >
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#1f3a5f] text-[11px] font-bold text-white">{k + 1}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <span className="block h-full rounded-full bg-sky-500" style={{ width: `${r.v === null ? 0 : Math.round((r.v / max) * 100)}%` }} />
                </span>
                <span data-anti-ocr className="w-[78px] shrink-0 text-right text-[15px] font-bold tabular-nums text-slate-900">
                  {r.v === null ? <span className="text-slate-400">—</span> : <AntiOcrText text={`${fr(r.v)} mm`} size={15} weight={700} />}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 rounded-xl bg-slate-50 p-3 text-center text-xs text-slate-500">Aucun creux détecté{double ? ' sur ce profil' : ''}.</p>
      )}

      {depths === null && shown.length > 0 && <p className="m-0 text-[11px] text-amber-700">Échelle pas encore posée : écarts en mm dès qu’elle l’est.</p>}

      {onButeeAdjust && (
        <div className="flex items-center gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
          <span>Repère butée</span>
          <span className="ml-auto flex gap-1">
            {([-1, 1] as const).map((d) => (
              <button key={d} onClick={() => onButeeAdjust(d)} title={d < 0 ? 'Raccourcir' : 'Allonger'} className="h-6 w-7 rounded-md bg-slate-100 font-bold text-slate-700 hover:bg-slate-200">
                {d < 0 ? '−' : '+'}
              </button>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}
