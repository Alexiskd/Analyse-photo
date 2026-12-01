import { type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';

interface Props {
  /** Angle d'affichage de la photo (radians). */
  angle: number;
  /** Photo affichée en miroir. */
  miroir: boolean;
  /** Dents retournées par l'utilisateur (repère de la clé inversé). */
  retournee: boolean;
  /** Nouvel angle demandé (radians, + = sens horaire à l'écran). */
  onAngle: (angle: number) => void;
  onMiroir: () => void;
  onRetourner: () => void;
  onFermer: () => void;
  disabled?: boolean;
}

const DEG = Math.PI / 180;
const POS_KEY = 'boussole-position';
const norm = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Boussole d'orientation, déplaçable à la main (poignée en haut ; position gardée dans ce navigateur) :
 * - glisser sur la rose : la photo tourne avec le doigt / la souris (Maj : par pas de 15°) ;
 * - molette sur la rose : 0,5° par cran (Maj : 0,1°, Ctrl : 5°) ;
 * - boutons : ↺ 90° / ↻ 90°, −0,5° / +0,5°, 0° (droite), Miroir, Retourner (dents de l'autre côté).
 */
export function Compass({ angle, miroir, retournee, onAngle, onMiroir, onRetourner, onFermer, disabled }: Props) {
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null');
      if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) return v;
    } catch {
      /* position par défaut */
    }
    return { x: 16, y: 16 };
  });
  const rose = useRef<SVGSVGElement>(null);
  const angleRef = useRef(angle);
  angleRef.current = angle;
  const onAngleRef = useRef(onAngle);
  onAngleRef.current = onAngle;

  // Molette sur la rose : écouteur non passif (la photo tourne sans zoomer ni faire défiler la page).
  useEffect(() => {
    const el = rose.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (disabled) return;
      const pas = e.shiftKey ? 0.1 : e.ctrlKey || e.metaKey ? 5 : 0.5;
      onAngleRef.current(angleRef.current + Math.sign(e.deltaY || e.deltaX) * pas * DEG);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [disabled]);

  // Déplacement de la boussole par sa poignée.
  const glisserBoussole = (e: RPointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX - pos.x, y0 = e.clientY - pos.y;
    const parent = (e.currentTarget as HTMLElement).closest('[data-boussole]')?.parentElement;
    const move = (ev: PointerEvent) => {
      const r = parent?.getBoundingClientRect();
      const maxX = (r?.width ?? window.innerWidth) - 60, maxY = (r?.height ?? window.innerHeight) - 60;
      setPos({ x: Math.max(0, Math.min(maxX, ev.clientX - x0)), y: Math.max(0, Math.min(maxY, ev.clientY - y0)) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setPos((p) => {
        try {
          localStorage.setItem(POS_KEY, JSON.stringify(p));
        } catch {
          /* position non gardée */
        }
        return p;
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // Rotation libre : l'angle suit le pointeur autour du centre de la rose.
  const tournerRose = (e: RPointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const a0 = Math.atan2(e.clientY - cy, e.clientX - cx), base = angleRef.current;
    const move = (ev: PointerEvent) => {
      let a = base + norm(Math.atan2(ev.clientY - cy, ev.clientX - cx) - a0);
      if (ev.shiftKey) a = Math.round(a / (15 * DEG)) * 15 * DEG;
      onAngleRef.current(a);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const deg = norm(angle) / DEG;
  const ticks = Array.from({ length: 36 }, (_, i) => i * 10);
  const btn = 'h-7 min-w-7 rounded-md bg-slate-100 px-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-200 disabled:opacity-40';
  return (
    <div
      data-boussole
      className="absolute z-[5] w-[168px] select-none rounded-2xl bg-white/95 shadow-xl ring-1 ring-black/10 backdrop-blur"
      style={{ left: pos.x, top: pos.y, touchAction: 'none' }}
    >
      <div onPointerDown={glisserBoussole} className="flex cursor-move items-center justify-between rounded-t-2xl bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-white" title="Glisser pour déplacer la boussole">
        <span>⠿ Orientation</span>
        <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={onFermer} className="leading-none text-white/80 hover:text-white" title="Fermer">
          ✕
        </button>
      </div>
      <div className="flex flex-col items-center gap-1.5 p-2">
        <svg
          ref={rose}
          onPointerDown={tournerRose}
          width="128"
          height="128"
          viewBox="-56 -56 112 112"
          className={disabled ? 'opacity-50' : 'cursor-grab active:cursor-grabbing'}
          style={{ touchAction: 'none' }}
        >
          <title>Glisser pour tourner la photo (Maj : pas de 15°) ; molette : 0,5° par cran</title>
          <circle r="54" fill="#0f172a" />
          <g transform={`rotate(${deg})`}>
            {ticks.map((t) => (
              <line key={t} x1="0" y1={-50} x2="0" y2={t % 90 === 0 ? -40 : t % 30 === 0 ? -44 : -47} stroke={t === 0 ? '#ff4081' : '#94a3b8'} strokeWidth={t % 90 === 0 ? 2 : 1} transform={`rotate(${t})`} />
            ))}
            {(['N', 'E', 'S', 'O'] as const).map((l, i) => (
              <text key={l} x="0" y="-29" textAnchor="middle" dominantBaseline="middle" fontSize="10" fontWeight="700" fill={l === 'N' ? '#ff4081' : '#e2e8f0'} transform={`rotate(${i * 90})`}>
                {l}
              </text>
            ))}
            {/* Lame de la clé : horizontale quand la photo est droite ; dents côté rose (haut). */}
            <rect x="-22" y="-3" width="44" height="6" rx="1.5" fill="#00e676" transform={miroir ? 'scale(-1,1)' : undefined} />
            <path d={retournee ? 'M-14 3 l4 6 l4 -6 l4 6 l4 -6' : 'M-14 -3 l4 -6 l4 6 l4 -6 l4 6'} stroke="#ff4081" strokeWidth="1.6" fill="none" strokeLinejoin="round" />
          </g>
          {/* Repère fixe de l'écran (haut). */}
          <path d="M0 -55 L-5 -47 L5 -47 Z" fill="#facc15" />
          <circle r="3" fill="#facc15" />
        </svg>
        <div className="flex items-center gap-1 tabular-nums">
          <button type="button" disabled={disabled} onClick={() => onAngle(angle - 0.5 * DEG)} className={btn} title="−0,5°">
            −
          </button>
          <button type="button" disabled={disabled} onClick={() => onAngle(0)} className="w-14 rounded-md text-center text-xs font-bold text-slate-800 hover:bg-slate-100" title="Remettre à 0°">
            {deg.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°
          </button>
          <button type="button" disabled={disabled} onClick={() => onAngle(angle + 0.5 * DEG)} className={btn} title="+0,5°">
            +
          </button>
        </div>
        <div className="grid w-full grid-cols-2 gap-1">
          <button type="button" disabled={disabled} onClick={() => onAngle(angle - 90 * DEG)} className={btn} title="Quart de tour à gauche">
            ↺ 90°
          </button>
          <button type="button" disabled={disabled} onClick={() => onAngle(angle + 90 * DEG)} className={btn} title="Quart de tour à droite">
            ↻ 90°
          </button>
          <button type="button" disabled={disabled} onClick={onMiroir} className={`${btn} ${miroir ? '!bg-sky-600 !text-white' : ''}`} title="Photo en miroir (gauche ↔ droite)">
            ⇋ Miroir
          </button>
          <button type="button" disabled={disabled} onClick={onRetourner} className={`${btn} ${retournee ? '!bg-pink-600 !text-white' : ''}`} title="Retourner la clé : dents de l'autre côté">
            ⇅ Retourner
          </button>
        </div>
      </div>
    </div>
  );
}
