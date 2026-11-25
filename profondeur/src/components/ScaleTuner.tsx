import { useEffect, useRef } from 'react';

interface Props {
  axis: 'x' | 'y';
  /** Correcteur de l'axe (1 = échelle de base). */
  factor: number;
  /** Échelle de base (mm/px). */
  base: number;
  onChange: (factor: number) => void;
}

const MIN = 0.8, MAX = 1.2;
const clamp = (f: number) => Math.min(MAX, Math.max(MIN, Math.round(f * 1e5) / 1e5));

/**
 * Réglage en direct de l'échelle d'un axe : − / + (maintenir pour accélérer), curseur ± 20 %,
 * saisie directe en µm/px. Les profondeurs (Y) ou positions (X) sont recalculées à chaque pas.
 */
export default function ScaleTuner({ axis, factor, base, onChange }: Props) {
  const cur = useRef(factor);
  cur.current = factor;
  const timer = useRef<number | null>(null);
  const stop = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  useEffect(() => stop, []);

  const nudge = (dir: 1 | -1) => {
    let n = 0;
    const tick = () => {
      // 0,1 % par pas, puis 0,5 % après 10 pas maintenus.
      const step = n < 10 ? 0.001 : 0.005;
      const next = clamp((cur.current ?? 1) + dir * step);
      cur.current = next;
      onChange(next);
      n++;
      timer.current = window.setTimeout(tick, n === 1 ? 400 : 70);
    };
    tick();
  };
  const hold = (dir: 1 | -1) => ({
    onPointerDown: () => { stop(); nudge(dir); },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
  });

  const um = base * factor * 1000;
  return (
    <div className="tuner">
      <div className="tuner-row">
        <span className="axis">{axis.toUpperCase()}</span>
        <button className="step" aria-label="Diminuer" {...hold(-1)}>−</button>
        <input
          type="range"
          min={MIN}
          max={MAX}
          step={0.0005}
          value={factor}
          onChange={(e) => onChange(clamp(parseFloat(e.target.value)))}
        />
        <button className="step" aria-label="Augmenter" {...hold(1)}>+</button>
      </div>
      <div className="tuner-row">
        <label className="inline">
          <input
            key={um.toFixed(2)}
            inputMode="decimal"
            defaultValue={um.toFixed(2).replace('.', ',')}
            onBlur={(e) => {
              const v = parseFloat(e.target.value.replace(',', '.'));
              if (v > 0) onChange(clamp(v / 1000 / base));
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          />
          µm/px
        </label>
        <span className="muted">{factor === 1 ? 'échelle de base' : `${factor > 1 ? '+' : '−'}${Math.abs((factor - 1) * 100).toFixed(1).replace('.', ',')} %`}</span>
        <button className="link" onClick={() => onChange(1)} disabled={factor === 1}>Réinitialiser</button>
      </div>
      <small className="muted">{axis === 'x' ? 'X : positions des coupes le long de la lame.' : 'Y : hauteurs et profondeurs des creux.'}</small>
    </div>
  );
}
