import type { Cut } from '../lib/types.ts';

interface Props {
  profile: Float64Array;
  nominal: number;
  cuts: Cut[];
  mmPerPxX: number | null;
  mmPerPxY: number | null;
  onAddCut: (xPx: number) => void;
}

const W = 640, H = 200, L = 44, R = 10, T = 12, B = 26;

/** Profil de la lame (hauteur le long de X) ; clic = coupe ajoutée à cet endroit. */
export default function ProfileChart({ profile, nominal, cuts, mmPerPxX, mmPerPxY, onAddCut }: Props) {
  const mmPerPx = mmPerPxX;
  const k = mmPerPxX ?? 1;
  const ky = mmPerPxY ?? 1;
  const unit = mmPerPx ? 'mm' : 'px';
  const n = profile.length;
  const yMax = Math.max(nominal * 1.15, 1);
  const sx = (i: number) => L + (i / Math.max(1, n - 1)) * (W - L - R);
  const sy = (v: number) => T + (1 - Math.max(0, v) / yMax) * (H - T - B);
  const stride = Math.max(1, Math.floor(n / 600));
  let d = '';
  for (let i = 0; i < n; i += stride) d += `${i ? 'L' : 'M'}${sx(i).toFixed(1)},${sy(profile[i]).toFixed(1)}`;
  const ticks = 6;
  return (
    <svg
      className="chart"
      viewBox={`0 0 ${W} ${H}`}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const x = ((e.clientX - r.left) / r.width) * W;
        const i = ((x - L) / (W - L - R)) * (n - 1);
        if (i >= 0 && i <= n - 1) onAddCut(i);
      }}
    >
      <rect x={L} y={T} width={W - L - R} height={H - T - B} className="chart-bg" />
      {Array.from({ length: ticks + 1 }, (_, j) => {
        const i = ((n - 1) * j) / ticks;
        return (
          <g key={j}>
            <line x1={sx(i)} x2={sx(i)} y1={T} y2={H - B} className="grid" />
            <text x={sx(i)} y={H - B + 14} textAnchor="middle">{((i * k)).toFixed(mmPerPx ? 1 : 0)}</text>
          </g>
        );
      })}
      <text x={W - R} y={H - 2} textAnchor="end">X ({unit}, depuis la butée)</text>
      <text x={4} y={sy(nominal) + 4}>{(nominal * ky).toFixed(mmPerPx ? 2 : 0)}</text>
      <text x={4} y={sy(0) + 4}>0</text>
      <line x1={L} x2={W - R} y1={sy(nominal)} y2={sy(nominal)} className="nominal" />
      <path d={d} className="profile" />
      {cuts.map((c) => (
        <g key={`${c.index}-${c.xPx}`} className={c.source === 'auto' ? 'cut' : 'cut manual'}>
          <line x1={sx(c.xPx)} x2={sx(c.xPx)} y1={sy(nominal)} y2={sy(c.bottomPx)} />
          <circle cx={sx(c.xPx)} cy={sy(c.bottomPx)} r={3.5} />
          <text x={sx(c.xPx)} y={sy(c.bottomPx) + 14} textAnchor="middle">{c.index}</text>
        </g>
      ))}
    </svg>
  );
}
