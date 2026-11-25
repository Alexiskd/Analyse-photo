import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as RMouseEvent, PointerEvent as RPointerEvent, WheelEvent as RWheelEvent } from 'react';
import { at, toFrame } from '../lib/frame.ts';
import type { Cut, Frame, Point } from '../lib/types.ts';

interface Props {
  image: HTMLCanvasElement | null;
  handles: { B: Point; P: Point } | null;
  frame: Frame | null;
  profile: Float64Array | null;
  nominal: number;
  cuts: Cut[];
  mmPerPx: number | null;
  onHandles: (h: { B: Point; P: Point }) => void;
  /** Double-clic / appui long sur la photo : coupe ajoutée à la position X (px depuis la butée). */
  onAddCut: (xPx: number) => void;
  onDropFile: (f: File) => void;
}

type View = { k: number; x: number; y: number };
type Drag = { kind: 'B' | 'P' } | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number } | null;

const fmt = (v: number) => v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function Viewer({ image, handles, frame, profile, nominal, cuts, mmPerPx, onHandles, onAddCut, onDropFile }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const cvs = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const [view, setView] = useState<View>({ k: 1, x: 0, y: 0 });
  const drag = useRef<Drag>(null);
  const press = useRef<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(() => {
    if (!image) return;
    const k = Math.min(size.w / image.width, size.h / image.height) * 0.95;
    setView({ k, x: (size.w - image.width * k) / 2, y: (size.h - image.height * k) / 2 });
  }, [image, size.w, size.h]);
  useEffect(() => fit(), [image]); // recadrage à chaque nouvelle photo seulement

  const toImg = (cx: number, cy: number): Point => [(cx - view.x) / view.k, (cy - view.y) / view.k];

  // Dessin.
  useEffect(() => {
    const c = cvs.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    if (!image) return;
    g.save();
    g.translate(view.x, view.y);
    g.scale(view.k, view.k);
    g.imageSmoothingEnabled = view.k < 2;
    g.drawImage(image, 0, 0);
    const px = 1 / view.k;
    g.lineWidth = 1.5 * px;
    if (frame) {
      // Axe X (dos de la lame) et axe Y.
      g.strokeStyle = '#22d3ee';
      g.beginPath();
      g.moveTo(...frame.origin);
      g.lineTo(...at(frame, frame.length, 0));
      g.stroke();
      g.beginPath();
      g.moveTo(...frame.origin);
      g.lineTo(...at(frame, 0, Math.max(nominal * 1.3, 40 * px)));
      g.stroke();
      g.fillStyle = '#22d3ee';
      g.font = `${12 * px}px system-ui, sans-serif`;
      g.fillText('X', ...at(frame, frame.length + 8 * px, -4 * px));
      g.fillText('Y', ...at(frame, -12 * px, Math.max(nominal * 1.3, 40 * px)));
      if (nominal > 0) {
        g.setLineDash([6 * px, 4 * px]);
        g.strokeStyle = 'rgba(34,211,238,.7)';
        g.beginPath();
        g.moveTo(...at(frame, 0, nominal));
        g.lineTo(...at(frame, frame.length, nominal));
        g.stroke();
        g.setLineDash([]);
      }
    }
    if (frame && profile) {
      g.strokeStyle = '#facc15';
      g.beginPath();
      for (let i = 0; i < profile.length; i++) {
        const p = at(frame, i, profile[i]);
        if (i) g.lineTo(...p);
        else g.moveTo(...p);
      }
      g.stroke();
    }
    if (frame) {
      g.font = `bold ${13 * px}px system-ui, sans-serif`;
      for (const c of cuts) {
        g.strokeStyle = c.source === 'auto' ? '#ef4444' : '#a855f7';
        g.lineWidth = 2 * px;
        g.beginPath();
        g.moveTo(...at(frame, c.xPx, nominal));
        g.lineTo(...c.point);
        g.stroke();
        g.fillStyle = g.strokeStyle;
        g.beginPath();
        g.arc(c.point[0], c.point[1], 3.5 * px, 0, Math.PI * 2);
        g.fill();
        const label = `${c.index}${mmPerPx ? ` · ${fmt(c.depthPx * mmPerPx)}` : ''}`;
        const [lx, ly] = at(frame, c.xPx, nominal + 14 * px);
        const w = g.measureText(label).width;
        g.fillStyle = 'rgba(15,23,42,.85)';
        g.fillRect(lx - w / 2 - 3 * px, ly - 11 * px, w + 6 * px, 15 * px);
        g.fillStyle = '#fff';
        g.fillText(label, lx - w / 2, ly);
      }
    }
    if (handles) {
      for (const [key, p, col, txt] of [['B', handles.B, '#22c55e', 'Butée'], ['P', handles.P, '#f97316', 'Pointe']] as const) {
        g.fillStyle = col;
        g.strokeStyle = '#fff';
        g.lineWidth = 2 * px;
        g.beginPath();
        g.arc(p[0], p[1], 7 * px, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.font = `bold ${12 * px}px system-ui, sans-serif`;
        g.fillText(txt, p[0] + 10 * px, p[1] + (key === 'B' ? 18 : -10) * px);
      }
    }
    g.restore();
  }, [image, view, size, frame, profile, nominal, cuts, handles, mmPerPx]);

  const hit = (p: Point): 'B' | 'P' | null => {
    if (!handles) return null;
    const r = 14 / view.k;
    if (Math.hypot(p[0] - handles.B[0], p[1] - handles.B[1]) < r) return 'B';
    if (Math.hypot(p[0] - handles.P[0], p[1] - handles.P[1]) < r) return 'P';
    return null;
  };
  const local = (e: RPointerEvent | RMouseEvent | RWheelEvent) => {
    const r = cvs.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const addAt = (cx: number, cy: number) => {
    if (!frame) return;
    const [s] = toFrame(frame, toImg(cx, cy));
    if (s >= 0 && s <= frame.length) onAddCut(s);
  };

  return (
    <div
      ref={wrap}
      className="viewer"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) onDropFile(f);
      }}
    >
      <canvas
        ref={cvs}
        style={{ width: size.w, height: size.h, touchAction: 'none' }}
        onPointerDown={(e) => {
          const [cx, cy] = local(e);
          const h = hit(toImg(cx, cy));
          drag.current = h ? { kind: h } : { kind: 'pan', sx: cx, sy: cy, vx: view.x, vy: view.y };
          (e.target as Element).setPointerCapture(e.pointerId);
          if (!h && e.pointerType !== 'mouse') press.current = window.setTimeout(() => { drag.current = null; addAt(cx, cy); }, 600);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const [cx, cy] = local(e);
          if (d.kind === 'pan') {
            if (Math.hypot(cx - d.sx, cy - d.sy) > 6 && press.current) { clearTimeout(press.current); press.current = null; }
            setView((v) => ({ ...v, x: d.vx + cx - d.sx, y: d.vy + cy - d.sy }));
          } else if (handles) {
            onHandles({ ...handles, [d.kind]: toImg(cx, cy) });
          }
        }}
        onPointerUp={() => {
          drag.current = null;
          if (press.current) { clearTimeout(press.current); press.current = null; }
        }}
        onDoubleClick={(e) => addAt(...local(e))}
        onWheel={(e) => {
          const [cx, cy] = local(e);
          const f = Math.exp(-e.deltaY * 0.0015);
          setView((v) => {
            const k = Math.max(0.05, Math.min(40, v.k * f));
            return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
          });
        }}
      />
      {!image && <div className="drop">Déposez une photo de la clé ici<br /><small>dents vers le haut, tête à gauche de préférence</small></div>}
      {image && (
        <div className="zoom">
          <button onClick={() => setView((v) => ({ k: v.k * 1.25, x: size.w / 2 - ((size.w / 2 - v.x) * 1.25), y: size.h / 2 - ((size.h / 2 - v.y) * 1.25) }))}>+</button>
          <button onClick={() => setView((v) => ({ k: v.k / 1.25, x: size.w / 2 - ((size.w / 2 - v.x) / 1.25), y: size.h / 2 - ((size.h / 2 - v.y) / 1.25) }))}>−</button>
          <button onClick={fit}>Ajuster</button>
        </div>
      )}
    </div>
  );
}
