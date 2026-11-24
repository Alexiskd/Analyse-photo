import { useEffect, useRef } from 'react';
import type { AiPoint, Annotation, Axes, Mode, Placement, Point, View } from '../types';
import { depthMm, mm3 } from '../lib/depth';
import { placed, scaleOf, toImage, toScreen, zoomAt } from '../lib/geometry';
import { makeProjector } from '../lib/perspective';

interface Props {
  source: CanvasImageSource | null;
  width: number;
  height: number;
  /** Vue commune (zoom et déplacement partagés par recto et verso). */
  view: View;
  /** Placement d'affichage de cette photo (rotation, échelle, centre) ; la photo elle-même n'est jamais modifiée. */
  place?: Placement | null;
  onViewChange: (v: View) => void;
  onSize: (w: number, h: number) => void;
  onFit: () => void;
  mode: Mode;
  pts: Point[];
  annotations: Annotation[];
  annotationStart: Point | null;
  axes: Axes | null;
  /** Nuage de points IA (cuvettes, alvéoles, perçages) et direction horizontale du cadre (axe X). */
  aiPoints?: AiPoint[];
  aiAxis?: Point | null;
  /** Affichage resserré (smartphone). */
  compact?: boolean;
  onImageClick: (p: Point, inside: boolean) => void;
}

const AXES_COLOR = '#00b7ff';
/** Tracé des axes en perspective (désactivé : axes parallèles au bas de la clé dans l'image). */
const PERSPECTIVE_AXES = false;

/** Croix latine graduée : X le long de la lame (long), Y perpendiculaire (court), graduations en mm (px sans échelle). */
const projectors = new WeakMap<object, (x: number, y: number) => Point>();

function drawAxes(ctx: CanvasRenderingContext2D, view: View, axes: Axes) {
  const { frame: f, mmPerPx, stepMm, pose } = axes;
  const unit = axes.unit ?? 'mm';
  const s = scaleOf(view);
  let P = (x: number, y: number): Point =>
    toScreen(view, [f.origin[0] + x * f.u[0] + y * f.n[0], f.origin[1] + x * f.u[1] + y * f.n[1]]);
  // Axes dessinés dans le plan de l'image, parallèles au bas de la clé (clé alignée horizontalement).
  // La perspective (pose) sert aux mesures, plus au tracé : projetées, les graduations penchaient.
  if (pose && unit === 'mm' && PERSPECTIVE_AXES) {
    // Perspective : graduations en mm projetées par la caméra three.js (alignées sur l'angle de la clé).
    let project = projectors.get(pose);
    if (!project) projectors.set(pose, (project = makeProjector(pose)));
    // Décalage de l'origine affichée (déplacée le long de X, axe X collé au bord bas de la clé)
    // par rapport à l'origine du modèle (épaulement sur le dos de la lame).
    const o = pose.corners.image[0];
    const shiftX = (f.origin[0] - o[0]) * f.u[0] + (f.origin[1] - o[1]) * f.u[1];
    const shiftY = (f.origin[0] - o[0]) * f.n[0] + (f.origin[1] - o[1]) * f.n[1];
    const proj = project;
    P = (x: number, y: number): Point => toScreen(view, proj((x + shiftX) * mmPerPx, (y + shiftY) * mmPerPx));
  }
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
  // Échelle connue : valeurs affichées en micromètres.
  const shown = unit === 'px' ? 'px' : 'mm';
  arrow(P(x0, 0), P(x1, 0), `X (${shown})`);
  arrow(P(0, y0), P(0, y1), `Y (${shown})`);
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
        const value = unit === 'px' ? String(+(k * stepMm).toFixed(2)) : (+(k * stepMm).toFixed(2)).toLocaleString('fr-FR');
        const t = along === 'x' ? P(v, -16 / s) : P(16 / s, v);
        ctx.fillText(value, t[0] - (along === 'x' ? ctx.measureText(value).width / 2 : -2), t[1] + 4);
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
  ctx.fillText(
    unit === 'px'
      ? '0 — repère image (px), sans échelle'
      : pose
        ? `0 — perspective : caméra ${pose.distanceMm} mm, ${pose.tiltDeg}°`
        : `0 — échelle ${(mmPerPx * 1000).toFixed(1)} µm/px`,
    o[0] + 8,
    o[1] + 16,
  );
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
    const { source, width, height, pts, annotations, annotationStart, axes } = latest.current;
    // Vue effective de cette photo : vue commune + placement (rotation dents au nord, échelle liée).
    const view = placed(latest.current.view, latest.current.place);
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
    // Photo complète, à sa taille d'origine, dessinée tournée et mise à l'échelle par la vue (pixels inchangés).
    const ca = Math.cos(view.angle ?? 0) * s, sa = Math.sin(view.angle ?? 0) * s;
    ctx.setTransform(dpr * ca, dpr * sa, -dpr * sa, dpr * ca, dpr * view.offset[0], dpr * view.offset[1]);
    ctx.drawImage(source, 0, 0, width, height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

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
      // Numéro du repère et, si l'échelle est connue, sa profondeur en mm (distance au bas de la clé).
      const d = depthMm([a, b], axes);
      ctx.fillText(d === null ? String(i + 1) : `${i + 1} · ${mm3(d)} mm`, x2 + 7, y2 - 2);
    });
    // Nuage de points IA : point + repère horizontal (parallèle à l'axe X du cadre de l'échelle).
    const { aiPoints, aiAxis } = latest.current;
    if (aiPoints?.length) {
      const [ux, uy] = aiAxis ?? [1, 0];
      const colors = { cuvette: '#ff8a00', alveole: '#ff3d8b', percage: '#b26bff' };
      ctx.font = 'bold 11px Roboto, Arial';
      for (const pt of aiPoints) {
        const [x, y] = toScreen(view, pt.image_px);
        ctx.strokeStyle = ctx.fillStyle = colors[pt.type];
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x - 12 * ux, y - 12 * uy);
        ctx.lineTo(x + 12 * ux, y + 12 * uy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, pt.type === 'cuvette' ? 3 : 5, 0, Math.PI * 2);
        if (pt.type === 'cuvette') ctx.fill();
        else ctx.stroke();
        ctx.fillText(`${pt.numero}${pt.type === 'cuvette' ? 'C' : pt.type === 'alveole' ? 'A' : 'P'}`, x + 14 * ux + 2, y + 14 * uy - 4);
      }
    }
    if (annotationStart) {
      const [x, y] = toScreen(view, annotationStart);
      ctx.strokeStyle = '#ffd500';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.font = '12px Roboto, Arial';
    ctx.fillStyle = 'white';
    ctx.fillText(
      latest.current.compact
        ? `Zoom ${Math.round(view.zoom * 100)}% · 2 doigts : zoom · glisser : déplacer`
        : `Zoom : ${Math.round(view.zoom * 100)}% | Molette : zoom | Glisser : déplacer | Double-clic : ajuster`,
      12,
      22,
    );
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

  // Doigts / pointeurs actifs : un seul = déplacer ou cliquer, deux = zoom par pincement.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; mx: number; my: number } | null>(null);
  const pinchState = () => {
    const [a, b] = [...pointers.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!p.source || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const [x, y] = local(e);
    pointers.current.set(e.pointerId, { x, y });
    canvasRef.current!.setPointerCapture(e.pointerId);
    if (pointers.current.size === 2) {
      pinch.current = pinchState();
      drag.current = null; // un pincement n'est jamais un clic
    } else if (pointers.current.size === 1) {
      drag.current = { x, y, dragged: false };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const [x, y] = local(e);
    pointers.current.set(e.pointerId, { x, y });
    if (pointers.current.size === 2 && pinch.current) {
      const now = pinchState();
      const prev = pinch.current;
      let v = zoomAt(p.view, now.mx, now.my, prev.dist > 0 ? now.dist / prev.dist : 1);
      v = { ...v, offset: [v.offset[0] + now.mx - prev.mx, v.offset[1] + now.my - prev.my] };
      pinch.current = now;
      p.onViewChange(v);
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = x - d.x;
    const dy = y - d.y;
    // Seuil plus large au doigt qu'à la souris pour distinguer appui et glissement.
    const threshold = e.pointerType === 'touch' ? 8 : p.mode === 'pan' ? 2 : 6;
    if (!d.dragged && Math.abs(dx) + Math.abs(dy) <= threshold) return;
    d.dragged = true;
    d.x = x;
    d.y = y;
    // Pendant un tracé, un glissement au doigt déplace quand même la photo (pas de clic).
    if (p.mode === 'pan' || e.pointerType === 'touch') p.onViewChange({ ...p.view, offset: [p.view.offset[0] + dx, p.view.offset[1] + dy] });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const d = drag.current;
    drag.current = null;
    if (!d || !p.source || p.mode === 'pan' || d.dragged) return;
    const [x, y] = local(e);
    const pt = toImage(placed(p.view, p.place), x, y);
    p.onImageClick(pt, pt[0] >= 0 && pt[0] < p.width && pt[1] >= 0 && pt[1] < p.height);
  };

  const onPointerCancel = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = null;
    drag.current = null;
  };

  return (
    <div ref={wrapRef} className="viewer">
      <canvas
        ref={canvasRef}
        style={{ cursor: p.mode === 'pan' ? 'grab' : 'crosshair' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onDoubleClick={p.onFit}
      />
    </div>
  );
}
