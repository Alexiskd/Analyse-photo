import { useEffect, useRef } from 'react';
import type { Annotation, Axes, Mode, Point, View } from '../types';
import { scaleOf, toImage, toScreen, zoomAt } from '../lib/geometry';

interface Props {
  source: CanvasImageSource | null;
  width: number;
  height: number;
  view: View;
  onViewChange: (v: View) => void;
  onSize: (w: number, h: number) => void;
  onFit: () => void;
  mode: Mode;
  pts: Point[];
  annotations: Annotation[];
  annotationStart: Point | null;
  axes: Axes | null;
  onImageClick: (p: Point, inside: boolean) => void;
}

const AXES_COLOR = '#00b7ff';

/** Croix latine graduée : X le long de la lame (long), Y perpendiculaire (court), graduations en mm. */
function drawAxes(ctx: CanvasRenderingContext2D, view: View, axes: Axes) {
  const { frame: f, mmPerPx, stepMm } = axes;
  const s = scaleOf(view);
  const P = (x: number, y: number): Point =>
    toScreen(view, [f.origin[0] + x * f.u[0] + y * f.n[0], f.origin[1] + x * f.u[1] + y * f.n[1]]);
  const stepPx = stepMm / mmPerPx;
  const tickScreen = stepPx * s;
  const marginX = (f.xMax - f.xMin) * 0.04;
  const height = f.yMax - f.yMin;
  const x0 = f.xMin - marginX;
  const x1 = f.xMax + marginX * 1.5;
  const y0 = Math.min(f.yMin, 0) - height * 0.15;
  const y1 = f.yMax + height * 0.35;
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = AXES_COLOR;
  ctx.lineWidth = 2;
  const seg = (a: Point, b: Point) => {
    ctx.beginPath();
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    ctx.stroke();
  };
  const arrow = (from: Point, to: Point, label: string) => {
    seg(from, to);
    const ang = Math.atan2(to[1] - from[1], to[0] - from[0]);
    ctx.beginPath();
    ctx.moveTo(...to);
    ctx.lineTo(to[0] - 12 * Math.cos(ang - 0.35), to[1] - 12 * Math.sin(ang - 0.35));
    ctx.lineTo(to[0] - 12 * Math.cos(ang + 0.35), to[1] - 12 * Math.sin(ang + 0.35));
    ctx.closePath();
    ctx.fill();
    ctx.font = 'bold 14px Arial';
    ctx.fillText(label, to[0] + 8 * Math.cos(ang) + 4, to[1] + 8 * Math.sin(ang) + 5);
  };
  arrow(P(x0, 0), P(x1, 0), 'X (mm)');
  arrow(P(0, y0), P(0, y1), 'Y (mm)');
  // Graduations : mineures si assez espacées à l'écran, majeures (et valeurs) toutes les 5.
  const showMinor = tickScreen >= 4;
  const showLabels = tickScreen * 5 >= 28;
  ctx.font = '11px Arial';
  ctx.lineWidth = 1.5;
  const ticks = (from: number, to: number, along: 'x' | 'y') => {
    for (let k = Math.ceil(from / stepPx); k * stepPx <= to; k++) {
      if (k === 0) continue;
      const major = k % 5 === 0;
      if (!major && !showMinor) continue;
      const len = (major ? 7 : 4) / s;
      const v = k * stepPx;
      const [a, b] = along === 'x' ? [P(v, -len), P(v, len)] : [P(-len, v), P(len, v)];
      seg(a, b);
      if (major && showLabels) {
        const value = +(k * stepMm).toFixed(2);
        const t = along === 'x' ? P(v, -16 / s) : P(16 / s, v);
        ctx.fillText(String(value), t[0] - (along === 'x' ? 8 : -2), t[1] + 4);
      }
    }
  };
  ticks(x0, x1, 'x');
  ticks(y0, y1, 'y');
  const o = P(0, 0);
  ctx.beginPath();
  ctx.arc(o[0], o[1], 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = 'bold 12px Arial';
  ctx.fillText(`0 — échelle ${(mmPerPx * 1000).toFixed(1)} µm/px`, o[0] + 8, o[1] + 16);
  ctx.restore();
}

/** Zone photo : zoom molette au curseur, glisser pour déplacer, double-clic pour ajuster. */
export function Viewer(p: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = useRef({ w: 0, h: 0 });
  const drag = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const latest = useRef(p);
  latest.current = p;
  const frame = useRef<number | null>(null);

  const draw = () => {
    frame.current = null;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { source, width, height, view, pts, annotations, annotationStart, axes } = latest.current;
    const dpr = window.devicePixelRatio || 1;
    const { w, h } = size.current;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#20252b';
    ctx.fillRect(0, 0, w, h);
    if (!source) return;
    const s = scaleOf(view);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = s > 1 ? 'low' : 'high';
    ctx.drawImage(source, view.offset[0], view.offset[1], width * s, height * s);

    if (axes) drawAxes(ctx, view, axes);

    if (pts.length) {
      const sp = pts.map((pt) => toScreen(view, pt));
      if (sp.length === 2) {
        ctx.strokeStyle = '#00f0b5';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(...sp[0]);
        ctx.lineTo(...sp[1]);
        ctx.stroke();
      }
      const color = sp.length === 1 ? '#ffd24a' : '#00f0b5';
      sp.forEach(([x, y], i) => {
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.font = '12px Arial';
        ctx.fillText(String(i + 1), x + 12, y - 8);
      });
    }
    ctx.font = 'bold 14px Arial';
    annotations.forEach(([a, b], i) => {
      const [x1, y1] = toScreen(view, a);
      const [x2, y2] = toScreen(view, b);
      ctx.strokeStyle = ctx.fillStyle = '#ffd500';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.fillText(String(i + 1), x2 + 7, y2 - 2);
    });
    if (annotationStart) {
      const [x, y] = toScreen(view, annotationStart);
      ctx.strokeStyle = '#ffd500';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.font = '12px Arial';
    ctx.fillStyle = 'white';
    ctx.fillText(`Zoom : ${Math.round(view.zoom * 100)}% | Molette : zoom | Glisser : déplacer | Double-clic : ajuster`, 12, 22);
  };

  const schedule = () => {
    if (frame.current == null) frame.current = requestAnimationFrame(draw);
  };

  useEffect(schedule);

  useEffect(() => {
    const wrap = wrapRef.current!;
    const canvas = canvasRef.current!;
    const ro = new ResizeObserver(() => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      size.current = { w, h };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      latest.current.onSize(w, h);
      schedule();
    });
    ro.observe(wrap);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!latest.current.source) return;
      const r = canvas.getBoundingClientRect();
      latest.current.onViewChange(zoomAt(latest.current.view, e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15));
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      ro.disconnect();
      canvas.removeEventListener('wheel', wheel);
      if (frame.current != null) cancelAnimationFrame(frame.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const local = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!p.source || e.button !== 0) return;
    const [x, y] = local(e);
    drag.current = { x, y, dragged: false };
    canvasRef.current!.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || p.mode !== 'pan') return;
    const [x, y] = local(e);
    const dx = x - d.x;
    const dy = y - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) d.dragged = true;
    d.x = x;
    d.y = y;
    p.onViewChange({ ...p.view, offset: [p.view.offset[0] + dx, p.view.offset[1] + dy] });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !p.source || p.mode === 'pan' || d.dragged) return;
    const [x, y] = local(e);
    const pt = toImage(p.view, x, y);
    p.onImageClick(pt, pt[0] >= 0 && pt[0] < p.width && pt[1] >= 0 && pt[1] < p.height);
  };

  return (
    <div ref={wrapRef} className="viewer">
      <canvas
        ref={canvasRef}
        style={{ cursor: p.mode === 'pan' ? 'grab' : 'crosshair' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={p.onFit}
      />
    </div>
  );
}
