import type { ReactNode } from 'react';
import MenuIcon from '@mui/icons-material/Menu';
import BuildIcon from '@mui/icons-material/Build';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import AssessmentIcon from '@mui/icons-material/Assessment';
import FitScreenIcon from '@mui/icons-material/FitScreen';

interface Props {
  hasImage: boolean;
  busy: boolean;
  /** Nombre affiché sur « Résultats » (repères + creux). */
  results: number;
  onMenu: () => void;
  onTools: () => void;
  onScan: () => void;
  onResults: () => void;
  onFit: () => void;
}

/** Barre du bas sur smartphone : menu, outils, gros bouton « Scanner » au centre, résultats, recentrer. */
export function MobileBar({ hasImage, busy, results, onMenu, onTools, onScan, onResults, onFit }: Props) {
  const item = (label: string, icon: ReactNode, onClick: () => void, disabled = false, badge?: number) => (
    <button
      onClick={onClick}
      disabled={disabled}
      className="relative flex flex-1 flex-col items-center gap-0.5 py-1.5 text-[11px] font-medium text-slate-500 active:text-blue-800 disabled:opacity-35"
    >
      <span className="text-[24px] leading-none">{icon}</span>
      {label}
      {!!badge && <span className="absolute right-[22%] top-0.5 min-w-[18px] rounded-full bg-sky-500 px-1 text-[10px] font-bold leading-[18px] text-white">{badge}</span>}
    </button>
  );
  return (
    <nav className="relative z-[5] flex items-end border-t border-slate-200 bg-white/95 px-1 pb-[max(6px,env(safe-area-inset-bottom))] pt-1 shadow-[0_-4px_20px_rgba(15,34,56,0.08)] backdrop-blur">
      {item('Menu', <MenuIcon fontSize="inherit" />, onMenu)}
      {item('Outils', <BuildIcon fontSize="inherit" />, onTools, false)}
      <div className="flex flex-1 justify-center">
        <button
          onClick={onScan}
          disabled={busy}
          aria-label="Scanner une clé"
          className="-mt-7 grid h-16 w-16 place-items-center rounded-full bg-gradient-to-br from-sky-400 to-blue-800 text-white shadow-xl shadow-blue-900/30 ring-4 ring-white active:scale-95 disabled:opacity-60"
        >
          <CameraAltIcon />
        </button>
      </div>
      {item('Résultats', <AssessmentIcon fontSize="inherit" />, onResults, !hasImage, results)}
      {item('Recentrer', <FitScreenIcon fontSize="inherit" />, onFit, !hasImage)}
    </nav>
  );
}
