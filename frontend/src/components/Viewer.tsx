import { useEffect, useRef } from 'react';
import type { AiPoint, Annotation, Axes, Bitting, DenseProfile, Mode, Placement, Point, View } from '../types';
import { depthMm, mm3 } from '../lib/depth';
import { placed, scaleOf, toImage, toScreen, zoomAt, type Guide } from '../lib/geometry';
import { levelsOf, pick } from '../lib/pyramid';
import { viewStore } from '../lib/viewStore';
import { makeProjector } from '../lib/perspective';

interface Props {
  source: CanvasImageSource | null;
  width: number;
  height: number;
  /** Placement d'affichage de cette photo (rotation, échelle, centre) ; la photo elle-même n'est jamais modifiée. */
  place?: Placement | null;
  onSize: (w: number, h: number) => void;
  onFit: () => void;
  mode: Mode;
  pts: Point[];
  annotations: Annotation[];
  annotationStart: Point | null;
  axes: Axes | null;
  /** Repère « Butée » (non numéroté) au cran de butée. */
  butee?: Annotation | null;
  /** Facteur de chiffrement de l'échelle X (graduations X affichées × facteur) ; Y reste en clair. */
  factorX?: number;
  /** Nuage de points IA (cuvettes, alvéoles, perçages) et direction horizontale du cadre (axe X). */
  aiPoints?: AiPoint[];
  aiAxis?: Point | null;
  /** Profil de taille superposé : courbe de hauteur de la lame et coupes numérotées (douteuses en orange). */
  bitting?: Bitting | null;
  /** Profil dense : repères du cran de butée à la pointe (toute la surface de la lame) et creux trouvés. */
  dense?: DenseProfile | null;
  /** Profondeur de chaque repère en mm (du haut de la dent la plus haute au bas du repère), même indice qu'annotations. */
  depths?: Array<number | null> | null;
  /** Repères à angle droit de la butée : dent la plus haute (côté dents) et dos de la lame (côté plat). */
  guides?: Guide[] | null;
  /** Affichage resserré (smartphone). */
  compact?: boolean;
  onImageClick: (p: Point, inside: boolean) => void;
}

const AXES_COLOR = '#00b7ff';
/** Repère vertical de la pointe (limite de l'axe X). */
const TIP_COLOR = '#ff4081';
/** Tracé des axes en perspective (désactivé : axes parallèles au bas de la clé dans l'image). */
const PERSPECTIVE_AXES = false;
/** Valeurs des graduations et échelle à l'origine : masquées (seules les profondeurs des repères s'affichent). */
const SHOW_SCALE_VALUES = false;

/** Croix latine graduée : X le long de la lame (long), Y perpendiculaire (court), graduations en mm (px sans échelle). */
const projectors = new WeakMap<object, (x: number, y: number) => Point>();

function drawAxes(ctx: CanvasRenderingContext2D, view: View, axes: Axes, factorX = 1) {
  const { frame: f, mmPerPx, stepMm, pose } = axes;
  const unit = axes.unit ?? 'mm';
  const s = scaleOf(view);
  // Repère orthonormé : X et Y unitaires et perpendiculaires, donc la même échelle (mm/px) sur les deux axes.
  const lu = Math.hypot(f.u[0], f.u[1]) || 1;
  const ux = f.u[0] / lu, uy = f.u[1] / lu;
  const side = -uy * f.n[0] + ux * f.n[1] >= 0 ? 1 : -1;
  const nx = -uy * side, ny = ux * side;
  let P = (x: number, y: number): Point =>
    toScreen(view, [f.origin[0] + x * ux + y * nx, f.origin[1] + x * uy + y * ny]);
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
  // Axe X collé au bas de la clé, de l'origine (cran de butée) jusqu'à la limite de la pointe (xMax).
  const tipX = f.xMax;
  const x0 = Math.min(0, f.xMin) - marginX * 0.5;
  const x1 = tipX;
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
  // Repère vertical de la pointe : parallèle à Y, à l'extrémité de l'axe X.
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = TIP_COLOR;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  seg(P(tipX, y0 * 0.5), P(tipX, y1));
  ctx.setLineDash([]);
  const tl = P(tipX, y1);
  ctx.font = 'bold 12px Arial';
  ctx.fillText('Pointe', tl[0] + 6, tl[1] - 4);
  ctx.restore();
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
      // Seules les profondeurs des repères sont affichées : pas de valeurs sur les graduations.
      if (major && showLabels && SHOW_SCALE_VALUES) {
        // Échelle X affichée chiffrée (× facteur X) ; Y (profondeur) en clair.
        const mm = k * stepMm * (along === 'x' && unit !== 'px' ? factorX : 1);
        const value = unit === 'px' ? String(+mm.toFixed(2)) : (+mm.toFixed(2)).toLocaleString('fr-FR');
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
  if (SHOW_SCALE_VALUES)
    ctx.fillText(
      unit === 'px'
        ? '0 — repère image (px), sans échelle'
        : pose
          ? `0 — perspective : caméra ${pose.distanceMm} mm, ${pose.tiltDeg}°`
          : factorX !== 1 ? '0 — échelle chiffrée' : `0 — échelle ${(mmPerPx * 1000).toFixed(1)} µm/px`,
      o[0] + 8,
      o[1] + 16,
    );
  ctx.restore();
}

const PROFILE_COLOR = '#00e676';
const CUT_COLOR = '#00e5ff';
const DOUBTFUL_COLOR = '#ff8a00';

/**
 * Profil de taille superposé à la photo : courbe de hauteur de la lame (bord des entailles), puis chaque
 * coupe numérotée directement sur la clé (cercle au fond de la coupe, numéro et niveau au-dessus).
 * Les coupes `doubtful` (écart > 25 % du pas) sont en orange.
 */
function drawProfile(ctx: CanvasRenderingContext2D, view: View, b: Bitting, up: Point) {
  const prof = b.profile ?? [];
  ctx.save();
  if (prof.length > 1) {
    ctx.strokeStyle = PROFILE_COLOR;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 3;
    ctx.beginPath();
    prof.forEach((pt, i) => {
      const [x, y] = toScreen(view, pt);
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  // Numéros posés au-dessus des entailles (côté des dents, vers le nord de l'écran).
  const [ux, uy] = up;
  const r = 7;
  ctx.font = 'bold 12px Roboto, Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const c of b.cuts) {
    const color = c.doubtful ? DOUBTFUL_COLOR : CUT_COLOR;
    const [x, y] = toScreen(view, c.point);
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fill();
    const lx = x + ux * 26;
    const ly = y + uy * 26;
    ctx.beginPath();
    ctx.moveTo(x + ux * 6, y + uy * 6);
    ctx.lineTo(lx - ux * r, ly - uy * r);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(lx, ly, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15,18,22,0.85)';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(String(c.index), lx, ly + 0.5);
    // Niveau lu (et « ? » si douteuse) au-dessus du numéro.
    ctx.font = '11px Roboto, Arial';
    ctx.fillText(`${c.level}${c.doubtful ? ' ?' : ''}`, lx + ux * 18, ly + uy * 18);
    ctx.font = 'bold 12px Roboto, Arial';
  }
  ctx.restore();
}

/** Source dessinable : dimensions non nulles (canvas, bitmap) ou image chargée. */
function sourceReady(s: CanvasImageSource): boolean {
  const o = s as { width?: number | SVGAnimatedLength; height?: number | SVGAnimatedLength; naturalWidth?: number; videoWidth?: number };
  if (typeof o.naturalWidth === 'number') return o.naturalWidth > 0;
  if (typeof o.videoWidth === 'number') return o.videoWidth > 0;
  return typeof o.width !== 'number' || typeof o.height !== 'number' || (o.width > 0 && o.height > 0);
}

const DENSE_COLOR = 'rgba(255, 213, 0, 0.35)';
const CREUX_COLOR = '#ff4081';
/** Sommet des dents (outil « dents »). */
const DENT_COLOR = '#22d3ee';

/**
 * Profil dense : un trait par repère (axe X → contour), fonds de creux numérotés avec leur profondeur.
 * Chaque repère s'arrête sur la ligne du côté plat (`flat`, segment du guide « Côté plat ») : la base du trait
 * est ramenée à l'intersection avec cette ligne (raccourcie sous la tête ronde, prolongée si elle la dépassait).
 */
function drawDense(
  ctx: CanvasRenderingContext2D,
  view: View,
  d: DenseProfile,
  labels = true,
  compact = false,
  flat: [Point, Point] | null = null,
) {
  ctx.save();
  ctx.strokeStyle = DENSE_COLOR;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const l of d.lines) {
    let p0: Point = l.base;
    if (flat) {
      const d1x = l.top[0] - l.base[0], d1y = l.top[1] - l.base[1];
      const d2x = flat[1][0] - flat[0][0], d2y = flat[1][1] - flat[0][1];
      const den = d1x * d2y - d1y * d2x;
      if (Math.abs(den) > 1e-9) {
        const qx = flat[0][0] - l.base[0], qy = flat[0][1] - l.base[1];
        const t = (qx * d2y - qy * d2x) / den;
        const s = (qx * d1y - qy * d1x) / den;
        const len = Math.hypot(d1x, d1y) || 1;
        // Base déplacée sur la ligne du côté plat : intersection dans l'étendue du guide, trait encore visible
        // (≥ 1,5 px) et pas de prolongement démesuré vers le bas.
        if (s >= 0 && s <= 1 && t > -0.97 && t < 0.97 && len * (1 - Math.max(0, t)) >= 1.5 && t * len >= -12)
          p0 = [l.base[0] + t * d1x, l.base[1] + t * d1y];
      }
    }
    const a = toScreen(view, p0), b = toScreen(view, l.top);
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.stroke();
  // Smartphone : libellés des creux (numéro + profondeur) un peu plus petits sur petit écran.
  ctx.font = `bold ${compact ? 10 : 11}px Roboto, Arial`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  for (const c of d.creux) {
    const [x, y] = toScreen(view, c.bottom);
    ctx.fillStyle = CREUX_COLOR;
    ctx.beginPath();
    ctx.arc(x, y, 3.5, 0, Math.PI * 2);
    ctx.fill();
    // Profondeur affichée par le repère du creux (un seul libellé) quand les profondeurs des repères sont connues.
    if (!labels) continue;
    const depth = c.depthMm !== null ? `${c.depthMm.toFixed(2)} mm` : `${c.depthPx.toFixed(1)} px`;
    ctx.fillStyle = 'rgba(15,18,22,0.85)';
    const label = `${c.index} · ${depth}`;
    const tw = ctx.measureText(label).width + 6;
    ctx.fillRect(x - tw / 2, y - 22, tw, 14);
    ctx.fillStyle = CREUX_COLOR;
    ctx.fillText(label, x, y - 9);
  }
  // Outil « dents » : sommet de chaque dent des deux bords (losange) et son numéro, posé vers l'extérieur de la lame.
  ctx.textBaseline = 'middle';
  for (const t of d.dents ?? []) {
    const [x, y] = toScreen(view, t.sommet);
    ctx.fillStyle = DENT_COLOR;
    ctx.beginPath();
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x + 4, y);
    ctx.lineTo(x, y + 4);
    ctx.lineTo(x - 4, y);
    ctx.closePath();
    ctx.fill();
    if (compact) continue;
    const [px, py] = toScreen(view, t.pied);
    const dl = Math.hypot(x - px, y - py) || 1;
    ctx.fillText(`D${t.index}`, x + ((x - px) / dl) * 12, y + ((y - py) / dl) * 12);
  }
  ctx.restore();
}

/**
 * Zone photo : zoom molette au curseur, glisser pour déplacer, double-clic pour ajuster.
 *
 * Rapide par construction :
 * - deux calques : la photo (redessinée seulement quand la vue, l'image ou le placement changent) et, par-dessus,
 *   les axes et les repères (redessinés seuls quand on trace) ;
 * - la vue (zoom, déplacement) vient de `viewStore`, hors de React : déplacer ou zoomer ne redessine que les canvas ;
 * - pyramide d'images : en dézoom, la copie réduite adaptée est dessinée au lieu de la photo pleine taille ;
 * - lissage léger pendant le mouvement, lissage fin 150 ms après l'arrêt.
 */
export function Viewer(p: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = useRef({ w: 0, h: 0 });
  const drag = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const latest = useRef(p);
  latest.current = p;
  const frame = useRef<number | null>(null);
  const need = useRef({ photo: true, overlay: true });
  /** Fin de mouvement (lissage fin quand on s'arrête). */
  const moving = useRef<{ until: number; timer: number | null }>({ until: 0, timer: null });

  /** Vue effective de cette photo : vue commune + placement (rotation dents au nord, échelle liée). */
  const effView = () => placed(viewStore.get(), latest.current.place);

  const drawPhoto = () => {
    const canvas = photoRef.current;
    if (!canvas) return;
    const { source, width, height } = latest.current;
    const view = effView();
    const dpr = window.devicePixelRatio || 1;
    const { w, h } = size.current;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#20252b';
    ctx.fillRect(0, 0, w, h);
    if (!source) return;
    const s = scaleOf(view);
    const interacting = performance.now() < moving.current.until;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = interacting || s > 1 ? 'low' : 'high';
    // Copie de la pyramide adaptée au zoom (au moins 1 pixel d'image par pixel d'écran).
    const img = pick(levelsOf(source, width, height, () => schedule('photo')), width * s * dpr);
    // Photo complète, à sa taille d'origine, dessinée tournée et mise à l'échelle par la vue (pixels inchangés).
    // Écran = offset + s·R(angle)·M·photo, M = miroir horizontal si la clé est affichée en miroir (tête à gauche).
    const ca = Math.cos(view.angle ?? 0) * s, sa = Math.sin(view.angle ?? 0) * s;
    const fx = view.flip ? -1 : 1;
    ctx.setTransform(dpr * ca * fx, dpr * sa * fx, -dpr * sa, dpr * ca, dpr * view.offset[0], dpr * view.offset[1]);
    // Photo pas encore décodée ou zone d'affichage vide : rien à dessiner (drawImage refuse une source de taille 0).
    if (!(width > 0 && height > 0) || !sourceReady(img)) return;
    ctx.drawImage(img, 0, 0, width, height);
  };

  // Lot 11 : calque fixe (axes, profil dense, profil de taille, butée, guides) gardé en cache ; il n'est redessiné que
  // si la vue, la taille ou l'une de ces données change. Les repères, eux, sont redessinés à chaque fois.
  const fixed = useRef<{ canvas: HTMLCanvasElement | null; key: unknown[] }>({ canvas: null, key: [] });
  const drawFixed = (ctx: CanvasRenderingContext2D, view: View) => {
    const { axes, dense, guides, bitting, depths, compact, factorX, butee } = latest.current;
    if (axes) drawAxes(ctx, view, axes, factorX ?? 1);
    // Ligne du côté plat (dos de la lame) : les repères du profil dense s'y arrêtent.
    const flatGuide = guides?.find((g) => g.label.startsWith('Côté plat')) ?? null;
    if (dense?.lines.length) drawDense(ctx, view, dense, !depths?.some((v) => v !== null), !!compact, flatGuide?.seg ?? null);
    if (bitting && (bitting.profile?.length || bitting.cuts.length)) {
      // Clé affichée dents au nord : numéros posés au-dessus des entailles.
      const up: Point = [0, -1];
      drawProfile(ctx, view, bitting, up);
    }
    // Smartphone : numéro + profondeur (mm) du repère en police un peu plus petite, lisible à côté du trait.
    ctx.font = `bold ${compact ? 12 : 14}px Arial`;
    if (butee) {
      const [x1, y1] = toScreen(view, butee[0]);
      const [x2, y2] = toScreen(view, butee[1]);
      ctx.strokeStyle = ctx.fillStyle = '#ff8a00';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.fillText('0 · Butée', x2 + 7, y2 - 2);
    }
    // Repères à angle droit de la butée : haut de la dent la plus haute et côté plat (dos de la lame).
    for (const g of guides ?? []) {
      const [x1, y1] = toScreen(view, g.seg[0]);
      const [x2, y2] = toScreen(view, g.seg[1]);
      ctx.strokeStyle = ctx.fillStyle = '#00e676';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 4]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillText(g.label, x2 + 7, y2 + 4);
    }
  };

  const drawOverlay = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { source, pts, annotations, annotationStart, axes } = latest.current;
    const view = effView();
    const dpr = window.devicePixelRatio || 1;
    const { w, h } = size.current;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // Zone d'affichage de taille nulle (panneau replié, page en arrière-plan) : rien à dessiner — sinon drawImage
    // lève « InvalidStateError » sur le calque fixe de 0 px et l'affichage s'arrête.
    if (!source || !canvas.width || !canvas.height) return;
    const L = latest.current;
    const key = [view.base, view.zoom, view.offset[0], view.offset[1], view.angle, view.flip, w, h, dpr, L.axes, L.dense, L.guides, L.bitting, L.depths, L.compact, L.factorX, L.butee];
    const f = fixed.current;
    if (!f.canvas || f.key.length !== key.length || key.some((v, i) => v !== f.key[i])) {
      const c = f.canvas ?? document.createElement('canvas');
      c.width = canvas.width;
      c.height = canvas.height;
      const fc = c.getContext('2d')!;
      fc.setTransform(dpr, 0, 0, dpr, 0, 0);
      fc.clearRect(0, 0, w, h);
      drawFixed(fc, view);
      fixed.current = { canvas: c, key };
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(fixed.current.canvas!, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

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
    // Smartphone : numéro + profondeur (mm) du repère en police un peu plus petite, lisible à côté du trait.
    ctx.font = `bold ${latest.current.compact ? 12 : 14}px Arial`;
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
      const d = latest.current.depths ? (latest.current.depths[i] ?? null) : depthMm([a, b], axes);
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
        ? `Zoom ${Math.round(view.zoom * 100)}% · 2 doigts : zoom · glisser : déplacer · double appui : ajuster`
        : `Zoom : ${Math.round(view.zoom * 100)}% | Molette : zoom | Glisser : déplacer | Double-clic : ajuster`,
      12,
      22,
    );
    // Loupe (smartphone) : grossit la photo autour du doigt pendant l'appui dans un mode de placement
    // (repères, X,Y, origine) ; le point visé est la croix, posé exactement au relâcher.
    const lp = loupe.current;
    if (lp) {
      const r = 56;
      const Z = 3; // grossissement
      const cx = Math.min(Math.max(lp.x, r + 4), Math.max(r + 4, w - r - 4));
      const above = lp.y - r - 30;
      const cy = above >= r + 4 ? above : Math.max(r + 4, Math.min(lp.y + r + 30, h - r - 4));
      const sw = (2 * r) / Z;
      const sh = (2 * r) / Z;
      const sx = Math.min(Math.max(lp.x - sw / 2, 0), Math.max(0, w - sw));
      const sy = Math.min(Math.max(lp.y - sh / 2, 0), Math.max(0, h - sh));
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#20252b';
      ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
      if (photoRef.current?.width && photoRef.current.height) ctx.drawImage(photoRef.current, sx * dpr, sy * dpr, sw * dpr, sh * dpr, cx - r, cy - r, 2 * r, 2 * r);
      // Croix au point exact du doigt (le repère se pose là où elle est au relâcher).
      const px = cx + (lp.x - (sx + sw / 2)) * Z;
      const py = cy + (lp.y - (sy + sh / 2)) * Z;
      ctx.strokeStyle = '#ffd500';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px - 10, py);
      ctx.lineTo(px + 10, py);
      ctx.moveTo(px, py - 10);
      ctx.lineTo(px, py + 10);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, 2.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = 'rgba(255, 213, 0, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  };

  const run = () => {
    frame.current = null;
    const n = need.current;
    if (n.photo) drawPhoto();
    if (n.overlay) drawOverlay();
    need.current = { photo: false, overlay: false };
  };

  const schedule = (what: 'photo' | 'overlay' | 'all' = 'all') => {
    if (what !== 'overlay') need.current.photo = true;
    if (what !== 'photo') need.current.overlay = true;
    if (frame.current == null) frame.current = requestAnimationFrame(run);
  };

  // À chaque rendu React : calque des repères ; la photo seulement si l'image, sa taille ou son placement ont changé.
  const shown = useRef<{ source: unknown; width: number; height: number; place: unknown }>({ source: null, width: 0, height: 0, place: null });
  // Lot 11 : rendu React sans changement des données dessinées → aucun redessin (repères, mode et loupe compris).
  const drawn = useRef<unknown[]>([]);
  useEffect(() => {
    const prev = shown.current;
    const changed = prev.source !== p.source || prev.width !== p.width || prev.height !== p.height || prev.place !== p.place;
    shown.current = { source: p.source, width: p.width, height: p.height, place: p.place };
    const deps = [p.annotations, p.pts, p.annotationStart, p.axes, p.dense, p.guides, p.bitting, p.depths, p.aiPoints, p.aiAxis, p.butee, p.compact, p.factorX, p.mode];
    const same = deps.length === drawn.current.length && deps.every((v, i) => v === drawn.current[i]);
    drawn.current = deps;
    if (changed) schedule('all');
    else if (!same) schedule('overlay');
  });

  useEffect(() => {
    const wrap = wrapRef.current!;
    const canvas = canvasRef.current!;
    const photo = photoRef.current!;
    const ro = new ResizeObserver(() => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      size.current = { w, h };
      for (const c of [canvas, photo]) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
        c.style.width = `${w}px`;
        c.style.height = `${h}px`;
      }
      latest.current.onSize(w, h);
      schedule('all');
    });
    ro.observe(wrap);
    // Vue commune modifiée (ici ou dans l'autre visionneuse) : redessin des deux calques, lissage fin à l'arrêt.
    const unsubscribe = viewStore.subscribe(() => {
      const m = moving.current;
      m.until = performance.now() + 150;
      if (m.timer != null) clearTimeout(m.timer);
      m.timer = window.setTimeout(() => {
        m.timer = null;
        schedule('photo');
      }, 160);
      schedule('all');
    });
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!latest.current.source) return;
      const r = canvas.getBoundingClientRect();
      viewStore.set(zoomAt(viewStore.get(), e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15));
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      ro.disconnect();
      unsubscribe();
      canvas.removeEventListener('wheel', wheel);
      if (frame.current != null) cancelAnimationFrame(frame.current);
      if (moving.current.timer != null) clearTimeout(moving.current.timer);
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
  /** Loupe tactile : position du doigt pendant l'appui dans un mode de placement (repères, X,Y, origine). */
  const loupe = useRef<{ x: number; y: number } | null>(null);
  /** Double appui (recentrer) : dernier appui tactile court. */
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (!p.source || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const [x, y] = local(e);
    pointers.current.set(e.pointerId, { x, y });
    canvasRef.current!.setPointerCapture(e.pointerId);
    if (pointers.current.size === 2) {
      pinch.current = pinchState();
      drag.current = null; // un pincement n'est jamais un clic
      if (loupe.current) {
        loupe.current = null;
        schedule('overlay');
      }
    } else if (pointers.current.size === 1) {
      drag.current = { x, y, dragged: false };
      // Mode de placement au doigt : la loupe s'ouvre (le doigt cache le creux visé).
      if (e.pointerType === 'touch' && p.mode !== 'pan') {
        loupe.current = { x, y };
        schedule('overlay');
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const [x, y] = local(e);
    pointers.current.set(e.pointerId, { x, y });
    if (pointers.current.size === 2 && pinch.current) {
      const now = pinchState();
      const prev = pinch.current;
      let v = zoomAt(viewStore.get(), now.mx, now.my, prev.dist > 0 ? now.dist / prev.dist : 1);
      v = { ...v, offset: [v.offset[0] + now.mx - prev.mx, v.offset[1] + now.my - prev.my] };
      pinch.current = now;
      viewStore.set(v);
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
    if (e.pointerType === 'touch' && loupe.current) {
      // Viser au doigt : la loupe (et sa croix) suit le doigt, la photo ne bouge pas.
      loupe.current = { x, y };
      schedule('overlay');
      return;
    }
    // Pendant un tracé, un glissement au doigt déplace quand même la photo (pas de clic).
    if (p.mode === 'pan' || e.pointerType === 'touch') {
      const v = viewStore.get();
      viewStore.set({ ...v, offset: [v.offset[0] + dx, v.offset[1] + dy] });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const d = drag.current;
    drag.current = null;
    // Viser au doigt : même après un glissement, le point posé est l'endroit du relâcher (croix de la loupe).
    const aimed = e.pointerType === 'touch' && loupe.current !== null;
    if (loupe.current) {
      loupe.current = null;
      schedule('overlay');
    }
    if (!d || !p.source || (d.dragged && !aimed)) return;
    const [x, y] = local(e);
    // Double appui au doigt : ajuster la vue (équivalent du double-clic souris),
    // y compris en mode déplacement (double appui = double-clic souris).
    if (e.pointerType === 'touch' && !d.dragged && p.mode === 'pan') {
      const t0 = lastTap.current;
      const now = performance.now();
      if (t0 && now - t0.t < 350 && Math.hypot(x - t0.x, y - t0.y) < 36) {
        lastTap.current = null;
        p.onFit();
        return;
      }
      lastTap.current = { t: now, x, y };
    }
    if (p.mode === 'pan') return;
    const pt = toImage(effView(), x, y);
    p.onImageClick(pt, pt[0] >= 0 && pt[0] < p.width && pt[1] >= 0 && pt[1] < p.height);
  };

  const onPointerCancel = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = null;
    drag.current = null;
    if (loupe.current) {
      loupe.current = null;
      schedule('overlay');
    }
  };

  return (
    <div ref={wrapRef} className="viewer">
      {/* Calque photo (dessous) : ne reçoit pas les appuis. */}
      <canvas ref={photoRef} className="viewer-photo" aria-hidden="true" />
      {/* Calque des axes et repères (dessus) : reçoit les appuis, la molette et le pincement. */}
      <canvas
        ref={canvasRef}
        className="viewer-overlay"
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
