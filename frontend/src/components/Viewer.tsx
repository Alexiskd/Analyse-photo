import { useEffect, useRef } from 'react';
import type { Annotation, Mode, Point, View } from '../types';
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
  onImageClick: (p: Point, inside: boolean) => void;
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
    const { source, width, height, view, pts, annotations, annotationStart } = latest.current;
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
