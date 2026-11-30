import { useEffect, useRef } from 'react';

interface Props {
  /** Angle d'affichage de la photo (radians). */
  angle: number;
  /** Rotation demandée (radians, + = sens horaire à l'écran). */
  onRotate: (delta: number) => void;
}

const DEG = Math.PI / 180;

/**
 * Boussole de l'outil « Orientation » : la rose tourne avec la photo. Molette = 0,5° par cran, Maj = 0,1°, Ctrl = 5° ;
 * boutons ↺ / ↻ pour le tactile.
 */
export function Compass({ angle, onRotate }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const rotate = useRef(onRotate);
  rotate.current = onRotate;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Écouteur non passif : la molette tourne la photo sans zoomer ni faire défiler la page.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const pas = e.shiftKey ? 0.1 : e.ctrlKey || e.metaKey ? 5 : 0.5;
      rotate.current(Math.sign(e.deltaY || e.deltaX) * pas * DEG);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const deg = Math.atan2(Math.sin(angle), Math.cos(angle)) / DEG;
  const ticks = Array.from({ length: 36 }, (_, i) => i * 10);
  return (
    <div
      ref={ref}
      className="absolute bottom-3 right-3 z-[4] flex select-none flex-col items-center gap-1 rounded-2xl bg-white/90 p-2 shadow-xl ring-1 ring-black/10 backdrop-blur"
      title="Molette : tourner la photo (0,5° par cran, Maj : 0,1°, Ctrl : 5°)"
    >
      <svg width="112" height="112" viewBox="-56 -56 112 112">
        <circle r="52" fill="#0f172a" />
        <g transform={`rotate(${deg})`}>
          {ticks.map((t) => (
            <line key={t} x1="0" y1={-48} x2="0" y2={t % 90 === 0 ? -38 : t % 30 === 0 ? -42 : -45} stroke={t === 0 ? '#ff4081' : '#94a3b8'} strokeWidth={t % 90 === 0 ? 2 : 1} transform={`rotate(${t})`} />
          ))}
          {(['N', 'E', 'S', 'O'] as const).map((l, i) => (
            <text key={l} x="0" y="-27" textAnchor="middle" dominantBaseline="middle" fontSize="10" fontWeight="700" fill={l === 'N' ? '#ff4081' : '#e2e8f0'} transform={`rotate(${i * 90})`}>
              {l}
            </text>
          ))}
          {/* Axe de la lame : horizontal quand la photo est droite. */}
          <line x1="-20" y1="0" x2="20" y2="0" stroke="#00e676" strokeWidth="2.5" strokeLinecap="round" />
        </g>
        {/* Repère fixe de l'écran (haut). */}
        <path d="M0 -55 L-5 -47 L5 -47 Z" fill="#facc15" />
        <circle r="3" fill="#facc15" />
      </svg>
      <div className="flex items-center gap-1.5 text-xs font-semibold tabular-nums text-slate-800">
        <button type="button" onClick={() => onRotate(-0.5 * DEG)} className="h-6 w-6 rounded-md bg-slate-100 hover:bg-slate-200" title="−0,5°">
          ↺
        </button>
        <span className="w-14 text-center">{deg.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°</span>
        <button type="button" onClick={() => onRotate(0.5 * DEG)} className="h-6 w-6 rounded-md bg-slate-100 hover:bg-slate-200" title="+0,5°">
          ↻
        </button>
      </div>
    </div>
  );
}
