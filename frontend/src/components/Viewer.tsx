import { useEffect, useRef } from 'react';
import type { Affichage, AiPoint, Annotation, Axes, Bitting, DenseProfile, Mode, Placement, Point, ToolEdit, View } from '../types';
import { depthMm, mm3 } from '../lib/depth';
import { AFFICHAGE_DEFAUT } from '../types';
import { originAt, placed, scaleOf, toImage, toScreen, zoomAt, type Guide } from '../lib/geometry';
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
  /** Couleur de chaque repère de creux (double profil : bord du haut / bord du bas), même indice qu'annotations. */
  annotationColors?: string[] | null;
  /** Affichage de chaque outil et sous-outil (Paramètres) ; tout affiché sauf le nuage si absent. */
  affichage?: Affichage;
  /** Outil replacé à la main (glisser le corps : déplacer ; glisser une extrémité : étendre), validé au relâcher. */
  onEdit?: (e: ToolEdit) => void;
}

/** Partie d'un outil saisie à la souris ou au doigt (corps = déplacer, extrémité = étendre). */
type Target =
  | { t: 'axes-move' }
  | { t: 'axes-tip' }
  | { t: 'axes-ytop' }
  | { t: 'butee-move' }
  | { t: 'butee-top' }
  | { t: 'ann-move'; i: number }
  | { t: 'ann-end'; i: number; k: 0 | 1 }
  | { t: 'guide-move'; i: number }
  | { t: 'guide-end'; i: number; k: 0 | 1 };

/** Outils tels qu'au début du glissement. */
interface Snap {
  axes: Axes | null;
  butee: Annotation | null;
  annotations: Annotation[];
  guides: Guide[] | null;
}

/** Aperçu pendant le glissement : modification en cours (et repère Butée qui la suit). */
interface Preview {
  edit: ToolEdit;
  butee?: Annotation | null;
  /** Déplacement de toute l'échelle : les repères à angle droit suivent pendant l'aperçu. */
  shift?: Point;
}

const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const mul = (a: Point, k: number): Point => [a[0] * k, a[1] * k];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const unit = (a: Point): Point => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};
/** Distance d'un point à un segment (px écran). */
/** Distance d'un point à la droite (a, b) prolongée. */
function distLine(q: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = Math.hypot(dx, dy);
  return l < 1e-9 ? Math.hypot(q[0] - a[0], q[1] - a[1]) : Math.abs((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) / l;
}

function distSeg(q: Point, a: Point, b: Point): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(q, a), ab) / l2)) : 0;
  return Math.hypot(q[0] - a[0] - t * ab[0], q[1] - a[1] - t * ab[1]);
}
const sameTarget = (a: Target | null, b: Target | null) => JSON.stringify(a) === JSON.stringify(b);

const AXES_COLOR = '#00b7ff';
/** Repère vertical de la pointe (limite de l'axe X). */
const TIP_COLOR = '#ff4081';
/** Tracé des axes en perspective (désactivé : axes parallèles au bas de la clé dans l'image). */
const PERSPECTIVE_AXES = false;
/** Valeurs des graduations et échelle à l'origine : masquées (seules les profondeurs des repères s'affichent). */
const SHOW_SCALE_VALUES = false;

/** Croix latine graduée : X le long de la lame (long), Y perpendiculaire (court), graduations en mm (px sans échelle). */
const projectors = new WeakMap<object, (x: number, y: number) => Point>();

const CREUX_COLOR = '#ff4081';
const DENSE_COLOR = 'rgba(255, 213, 0, 0.35)';

/**
 * Profil dense : un trait par repère, dans la lame, du contour détouré (côté des entailles) jusqu'au côté bas lame.
 * Chaque trait est ramené entre les deux barres vertes : son pied sur la barre « Côté bas lame » (`flat`), son haut
 * jamais au-delà de la barre « Côté haut lame » (`top`).
 */
function drawDense(
  ctx: CanvasRenderingContext2D,
  view: View,
  d: DenseProfile,
  _labels = true,
  _compact = false,
  flat: [Point, Point] | null = null,
  top: [Point, Point] | null = null,
) {
  ctx.save();
  ctx.strokeStyle = DENSE_COLOR;
  ctx.lineWidth = 1;
  ctx.beginPath();
  // Paramètre t (0 = pied du trait, 1 = haut du trait) où la droite du trait coupe la droite d'une barre.
  const cut = (l: { base: Point; top: Point }, g: [Point, Point] | null): number | null => {
    if (!g) return null;
    const d1x = l.top[0] - l.base[0], d1y = l.top[1] - l.base[1];
    const d2x = g[1][0] - g[0][0], d2y = g[1][1] - g[0][1];
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-9) return null;
    const qx = g[0][0] - l.base[0], qy = g[0][1] - l.base[1];
    return (qx * d2y - qy * d2x) / den;
  };
  for (const l of d.lines) {
    const d1x = l.top[0] - l.base[0], d1y = l.top[1] - l.base[1];
    const tb = cut(l, flat);
    const th = cut(l, top);
    const t0 = tb ?? 0;
    const t1 = th !== null ? Math.min(1, th) : 1;
    // Trait hors de la lame (au-dessus du côté haut lame ou sous le côté bas lame) : pas dessiné.
    if (t1 <= t0) continue;
    const a = toScreen(view, [l.base[0] + t0 * d1x, l.base[1] + t0 * d1y]);
    const b = toScreen(view, [l.base[0] + t1 * d1x, l.base[1] + t1 * d1y]);
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.stroke();
  // Creux (points roses) : dessinés sur le haut de chaque repère de creux (calque des repères) ; dents non affichées.
  ctx.restore();
}


/** Barres « Côté bas lame » et « Côté haut lame » parmi les guides affichés. */
function lameGuides(guides: Guide[] | null | undefined) {
  const bas = guides?.find((g) => g.label.startsWith('Côté bas lame'))?.seg ?? null;
  const haut = guides?.find((g) => g.label.startsWith('Côté haut lame'))?.seg ?? null;
  return bas && haut ? { bas, haut } : null;
}

/**
 * Géométrie à l'écran de l'échelle X,Y (sans perspective) : projection, bornes des axes, poignées.
 * Avec les barres de la lame, l'axe Y va du côté bas lame au côté haut lame (hauteur de la lame), plus du bas de
 * la clé à la hauteur de la butée.
 */
function axesGeom(view: View, axes: Axes, guides?: Guide[] | null) {
  const f = axes.frame;
  // Repère orthonormé : X et Y unitaires et perpendiculaires, donc la même échelle (mm/px) sur les deux axes.
  const lu = Math.hypot(f.u[0], f.u[1]) || 1;
  const ux = f.u[0] / lu, uy = f.u[1] / lu;
  const side = -uy * f.n[0] + ux * f.n[1] >= 0 ? 1 : -1;
  const nx = -uy * side, ny = ux * side;
  // Axe X dessiné sur le bas de la tête (decalageX le long de Y), le repère de mesure restant sur le dos de la lame.
  const dX = axes.decalageX ?? 0;
  const P = (x: number, y: number): Point => toScreen(view, [f.origin[0] + x * ux + (y + dX) * nx, f.origin[1] + x * uy + (y + dX) * ny]);
  /** Coordonnées (x le long de X, y le long de Y) d'un point de la photo dans ce repère. */
  const local = (q: Point): Point => {
    const dx = q[0] - f.origin[0], dy = q[1] - f.origin[1];
    return [dx * ux + dy * uy, dx * nx + dy * ny - dX];
  };
  const marginX = (f.xMax - f.xMin) * 0.04;
  const height = f.yMax - f.yMin;
  const lg = lameGuides(guides);
  if (lg) {
    // Hauteur de la lame : milieu de chaque barre ramené sur l'axe Y.
    const yOf = (s: Annotation) => local([(s[0][0] + s[1][0]) / 2, (s[0][1] + s[1][1]) / 2])[1];
    const lameBas = yOf(lg.bas), lameHaut = yOf(lg.haut);
    const h = Math.abs(lameHaut - lameBas) || height;
    const sgn = lameHaut >= lameBas ? 1 : -1;
    return {
      P,
      local,
      u: [ux, uy] as Point,
      x0: Math.min(0, f.xMin) - marginX * 0.5,
      x1: f.xMax,
      y0: lameBas - sgn * h * 0.08,
      y1: lameHaut + sgn * h * 0.12,
      lame: { bas: lameBas, haut: lameHaut },
    };
  }
  return {
    P,
    local,
    u: [ux, uy] as Point,
    x0: Math.min(0, f.xMin) - marginX * 0.5,
    x1: f.xMax,
    y0: Math.min(f.yMin, 0) - height * 0.15,
    y1: f.yMax - dX + height * 0.35,
    lame: null as { bas: number; haut: number } | null,
  };
}

function drawAxes(ctx: CanvasRenderingContext2D, view: View, axes: Axes, factorX = 1, guides?: Guide[] | null, aff: Affichage = AFFICHAGE_DEFAUT) {
  const { frame: f, mmPerPx, stepMm, pose } = axes;
  const unit = axes.unit ?? 'mm';
  const s = scaleOf(view);
  const g = axesGeom(view, axes, guides);
  let P = g.P;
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
  // Axe X collé au bas de la clé, de l'origine (cran de butée) jusqu'à la limite de la pointe (xMax).
  const { x0, x1, y0, y1 } = g;
  const tipX = x1;
  const stepPx = stepMm / mmPerPx;
  const tickScreen = stepPx * s;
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
  if (aff.axeX) arrow(P(x0, 0), P(x1, 0), `X (${shown})`);
  if (aff.axeY) arrow(P(0, y0), P(0, y1), `Y (${shown})`);
  // Repère vertical de la pointe : parallèle à Y, à l'extrémité de l'axe X.
  if (aff.pointe) {
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = TIP_COLOR;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  seg(P(tipX, g.lame ? y0 : y0 * 0.5), P(tipX, y1));
  ctx.setLineDash([]);
  const tl = P(tipX, y1);
  ctx.font = 'bold 12px Arial';
  ctx.fillText('Pointe', tl[0] + 6, tl[1] - 4);
  ctx.restore();
  }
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
  if (aff.graduations && aff.axeX) ticks(x0, x1, 'x');
  if (!aff.graduations || !aff.axeY) {
    /* graduations Y masquées */
  } else if (g.lame) {
    // Échelle Y = hauteur de la lame : graduations depuis le côté bas lame jusqu'au côté haut lame, au pas mm/px Y.
    const { bas, haut } = g.lame;
    const sgn = haut >= bas ? 1 : -1;
    const stepY = unit === 'px' ? stepPx : stepMm / (axes.mmPerPxY ?? mmPerPx);
    const sy = stepY * s;
    for (let k = 1; k * stepY <= Math.abs(haut - bas) + 1e-6; k++) {
      const major = k % 5 === 0;
      if (!major && sy < 4) continue;
      const len = (major ? 7 : 4) / s;
      const v = bas + sgn * k * stepY;
      seg(P(-len, v), P(len, v));
    }
    // Bornes de l'échelle Y : côté bas lame (0) et côté haut lame.
    ctx.lineWidth = 2.5;
    for (const v of [bas, haut]) seg(P(-10 / s, v), P(10 / s, v));
    ctx.lineWidth = 1.5;
  } else ticks(y0, y1, 'y');
  const o = P(0, 0);
  if (aff.axeX || aff.axeY) {
    ctx.beginPath();
    ctx.arc(o[0], o[1], 4, 0, Math.PI * 2);
    ctx.fill();
  }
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

  // Outils replaçables à la main, comme des fenêtres : glisser le corps pour déplacer, une extrémité pour étendre.
  /** Glissement en cours sur un outil (aperçu dessiné ici, validé au relâcher ; gardé jusqu'au rendu suivant). */
  const edit = useRef<{ target: Target; snap: Snap; q0: Point; preview: Preview | null; committed?: boolean } | null>(null);
  /** Outil survolé à la souris (poignées affichées, curseur adapté). */
  const hover = useRef<Target | null>(null);

  /** Outils affichés : ceux de l'application, avec l'aperçu du glissement en cours. */
  const toolsShown = () => {
    const L = latest.current;
    let { axes, butee, guides, annotations } = { axes: L.axes, butee: L.butee ?? null, guides: L.guides ?? null, annotations: L.annotations };
    const pv = edit.current?.preview;
    if (pv) {
      const e = pv.edit;
      if (e.kind === 'axes') {
        axes = e.axes;
        if (pv.butee !== undefined) butee = pv.butee;
        const sh = pv.shift;
        if (sh && guides) guides = guides.map((g) => ({ ...g, seg: [add(g.seg[0], sh), add(g.seg[1], sh)] as Annotation }));
      } else if (e.kind === 'annotation') {
        annotations = annotations.map((a, i) => (i === e.index ? e.seg : a));
      } else if (guides) {
        guides = guides.map((g, i) => (i === e.index ? { ...g, seg: e.seg } : g));
      }
    }
    return { axes, butee, guides, annotations };
  };

  /** Partie d'outil sous le point écran (x, y) : extrémités d'abord, puis corps ; petits outils avant les grands. */
  const hitTest = (x: number, y: number, tol: number): Target | null => {
    const L = latest.current;
    if (!L.source || !L.onEdit) return null;
    const view = effView();
    const S = (q: Point) => toScreen(view, q);
    const q: Point = [x, y];
    const near = (a: Point) => Math.hypot(a[0] - x, a[1] - y) <= tol;
    const onSeg = (a: Point, b: Point) => distSeg(q, a, b) <= tol;
    const { axes, butee, guides, annotations } = toolsShown();
    const g = axes ? axesGeom(view, axes, guides) : null;
    /**
     * Pied du repère i (extrémité posée sur l'axe du bas de la lame, ou sur la barre du bord opposé en double profil) :
     * jamais déplacé par l'utilisateur, seul le fond du creux s'étend.
     */
    const piedOf = (i: number): 0 | 1 | -1 => {
      const haut = latest.current.annotationColors?.[i] === '#b388ff';
      const bar = guides?.find((gd) => gd.label.startsWith(haut ? 'Côté haut lame' : 'Côté bas lame'))?.seg;
      if (!bar) return -1;
      const d = (q: Point) => distLine(q, bar[0], bar[1]);
      const a = annotations[i];
      return d(a[0]) <= d(a[1]) ? 0 : 1;
    };
    // Extrémités (étendre).
    for (let i = annotations.length - 1; i >= 0; i--)
      for (const k of [1, 0] as const) if (near(S(annotations[i][k])) && k !== piedOf(i)) return { t: 'ann-end', i, k };
    if (butee && near(S(butee[1]))) return { t: 'butee-top' };
    if (g && near(g.P(0, 0))) return { t: 'axes-move' };
    if (g && near(g.P(g.x1, 0))) return { t: 'axes-tip' };
    // Échelle Y sur la hauteur de la lame : elle suit les barres (étirées à la main), pas de poignée propre.
    if (g && !g.lame && near(g.P(0, g.y1))) return { t: 'axes-ytop' };
    for (let i = (guides?.length ?? 0) - 1; i >= 0; i--)
      for (const k of [1, 0] as const) if (near(S(guides![i].seg[k]))) return { t: 'guide-end', i, k };
    // Corps (déplacer).
    for (let i = annotations.length - 1; i >= 0; i--) if (onSeg(S(annotations[i][0]), S(annotations[i][1]))) return { t: 'ann-move', i };
    if (butee && onSeg(S(butee[0]), S(butee[1]))) return { t: 'butee-move' };
    if (g && onSeg(g.P(g.x1, g.lame ? g.y0 : g.y0 * 0.5), g.P(g.x1, g.y1))) return { t: 'axes-tip' };
    for (let i = (guides?.length ?? 0) - 1; i >= 0; i--) if (onSeg(S(guides![i].seg[0]), S(guides![i].seg[1]))) return { t: 'guide-move', i };
    if (g && (onSeg(g.P(g.x0, 0), g.P(g.x1, 0)) || onSeg(g.P(0, g.y0), g.P(0, g.y1)))) return { t: 'axes-move' };
    return null;
  };

  /** Nouvelle géométrie de l'outil saisi pour un déplacement d (px de la photo) depuis le début du glissement. */
  const applyDrag = (target: Target, snap: Snap, d: Point): Preview | null => {
    const ax = snap.axes;
    const frameDirs = () => {
      const f = ax!.frame;
      const u = unit(f.u);
      const side = -u[1] * f.n[0] + u[0] * f.n[1] >= 0 ? 1 : -1;
      return { f, u, n: [-u[1] * side, u[0] * side] as Point };
    };
    switch (target.t) {
      case 'axes-move': {
        if (!ax) return null;
        const f = ax.frame;
        const b = snap.butee;
        return {
          edit: { kind: 'axes', what: 'deplacer', axes: { ...ax, frame: { ...f, origin: add(f.origin, d) } } },
          butee: b ? [add(b[0], d), add(b[1], d)] : b,
          shift: d,
        };
      }
      case 'axes-tip': {
        if (!ax) return null;
        const { f, u } = frameDirs();
        const xMax = Math.max(10, f.xMax + dot(d, u));
        const lengthPx = Math.max(10, f.lengthPx + (xMax - f.xMax));
        const keyLengthMm = ax.unit === 'px' ? Math.round(lengthPx) : Math.round(lengthPx * ax.mmPerPx * 1000) / 1000;
        return { edit: { kind: 'axes', what: 'pointe', axes: { ...ax, keyLengthMm, frame: { ...f, xMax, lengthPx } } } };
      }
      case 'axes-ytop': {
        if (!ax) return null;
        const { f, n } = frameDirs();
        const yMax = Math.max(f.yMin + 5, f.yMax + dot(d, n));
        return { edit: { kind: 'axes', what: 'hauteur', axes: { ...ax, frame: { ...f, yMax } } } };
      }
      case 'butee-move': {
        if (!ax) return null;
        const { f, u } = frameDirs();
        const dx = dot(d, u);
        const h = snap.butee ? Math.hypot(...sub(snap.butee[1], snap.butee[0])) : ax.buteeHeightPx;
        // Le cran de butée glisse le long de X ; la pointe ne bouge pas.
        const frame = originAt(f, add(f.origin, mul(u, dx)));
        const b = snap.butee;
        return {
          edit: { kind: 'axes', what: 'butee', axes: { ...ax, buteeHeightPx: h, frame } },
          butee: b ? [add(b[0], mul(u, dx)), add(b[1], mul(u, dx))] : b,
        };
      }
      case 'butee-top': {
        const b = snap.butee;
        if (!ax || !b) return null;
        const m = unit(sub(b[1], b[0]));
        const h = Math.max(2, Math.hypot(...sub(b[1], b[0])) + dot(d, m));
        return { edit: { kind: 'axes', what: 'hauteur-butee', axes: { ...ax, buteeHeightPx: h } }, butee: [b[0], add(b[0], mul(m, h))] };
      }
      case 'ann-move': {
        // Repère déplacé le long de X : il reste parallèle à Y, bas sur l'axe X.
        const a = snap.annotations[target.i];
        if (!a) return null;
        const u = ax ? frameDirs().u : ([1, 0] as Point);
        const s = mul(u, dot(d, u));
        return { edit: { kind: 'annotation', index: target.i, seg: [add(a[0], s), add(a[1], s)] } };
      }
      case 'ann-end': {
        const a = snap.annotations[target.i];
        if (!a) return null;
        const o = a[1 - target.k];
        const m = unit(sub(a[target.k], a[1 - target.k]));
        const len = Math.max(1, Math.hypot(...sub(a[target.k], o)) + dot(d, m));
        const seg: Annotation = [a[0], a[1]];
        seg[target.k] = add(o, mul(m, len));
        return { edit: { kind: 'annotation', index: target.i, seg } };
      }
      case 'guide-move': {
        // Repère à angle droit de la butée : déplacé le long de Y, il reste parallèle à X.
        const gd = snap.guides?.[target.i];
        if (!gd) return null;
        const n = ax ? frameDirs().n : ([0, -1] as Point);
        const s = mul(n, dot(d, n));
        return { edit: { kind: 'guide', index: target.i, seg: [add(gd.seg[0], s), add(gd.seg[1], s)] } };
      }
      case 'guide-end': {
        const gd = snap.guides?.[target.i];
        if (!gd) return null;
        const o = gd.seg[1 - target.k];
        const m = unit(sub(gd.seg[target.k], o));
        const len = Math.max(5, Math.hypot(...sub(gd.seg[target.k], o)) + dot(d, m));
        const seg: Annotation = [gd.seg[0], gd.seg[1]];
        seg[target.k] = add(o, mul(m, len));
        return { edit: { kind: 'guide', index: target.i, seg } };
      }
    }
  };

  /** Poignées (écran) de l'outil saisi ou survolé, et direction écran de l'étirement pour le curseur. */
  const handlesOf = (target: Target, view: View): { pts: Point[]; dir: Point | null } => {
    const { axes, butee, guides, annotations } = toolsShown();
    const S = (q: Point) => toScreen(view, q);
    const g = axes ? axesGeom(view, axes, guides) : null;
    const segOf = (seg: Annotation | undefined): Point[] => (seg ? [S(seg[0]), S(seg[1])] : []);
    const dirOf = (a: Point, b: Point): Point => unit(sub(b, a));
    switch (target.t) {
      case 'axes-move':
      case 'axes-tip':
      case 'axes-ytop': {
        if (!g) return { pts: [], dir: null };
        const pts = [g.P(0, 0), g.P(g.x1, 0), g.P(0, g.y1)];
        const dir = target.t === 'axes-tip' ? dirOf(pts[0], pts[1]) : target.t === 'axes-ytop' ? dirOf(pts[0], pts[2]) : null;
        return { pts, dir };
      }
      case 'butee-move':
      case 'butee-top': {
        const pts = segOf(butee ?? undefined);
        return { pts, dir: target.t === 'butee-top' && pts.length ? dirOf(pts[0], pts[1]) : null };
      }
      case 'ann-move':
      case 'ann-end': {
        const pts = segOf(annotations[target.i]);
        return { pts, dir: target.t === 'ann-end' && pts.length ? dirOf(pts[0], pts[1]) : null };
      }
      case 'guide-move':
      case 'guide-end': {
        const pts = segOf(guides?.[target.i]?.seg);
        return { pts, dir: target.t === 'guide-end' && pts.length ? dirOf(pts[0], pts[1]) : null };
      }
    }
  };

  /** Curseur façon fenêtre : flèches de déplacement sur le corps, double flèche d'étirement sur une extrémité. */
  const cursorFor = (target: Target | null): string => {
    if (!target) return latest.current.mode === 'pan' ? 'grab' : 'crosshair';
    const { dir } = handlesOf(target, effView());
    if (!dir) return 'move';
    const a = ((Math.atan2(dir[1], dir[0]) * 180) / Math.PI + 180) % 180;
    return a < 22.5 || a >= 157.5 ? 'ew-resize' : a < 67.5 ? 'nwse-resize' : a < 112.5 ? 'ns-resize' : 'nesw-resize';
  };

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
    const { bitting, compact, factorX, dense } = latest.current;
    const aff = latest.current.affichage ?? AFFICHAGE_DEFAUT;
    const { axes, guides, butee } = toolsShown();
    if (axes) drawAxes(ctx, view, axes, factorX ?? 1, guides, aff);
    // Nuage de repères (profil dense) : affiché seulement si coché dans les Paramètres, entre les deux barres vertes.
    if (aff.nuage && dense?.lines.length) {
      const flat = guides?.find((g) => g.label.startsWith('Côté bas lame'))?.seg ?? null;
      const top = guides?.find((g) => g.label.startsWith('Côté haut lame'))?.seg ?? null;
      drawDense(ctx, view, dense, true, !!compact, flat, top);
    }
    if (aff.profilTaille && bitting && (bitting.profile?.length || bitting.cuts.length)) {
      // Clé affichée dents au nord : numéros posés au-dessus des entailles.
      const up: Point = [0, -1];
      drawProfile(ctx, view, bitting, up);
    }
    // Smartphone : numéro + profondeur (mm) du repère en police un peu plus petite, lisible à côté du trait.
    ctx.font = `bold ${compact ? 12 : 14}px Arial`;
    if (butee && aff.butee) {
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
    for (const g of aff.barresLame ? (guides ?? []) : []) {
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
      if (aff.libellesBarres) ctx.fillText(g.label, x2 + 7, y2 + 4);
    }
  };

  const drawOverlay = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { source, pts, annotationStart } = latest.current;
    const { annotations, axes } = toolsShown();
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
    const sh = toolsShown();
    const key = [view.base, view.zoom, view.offset[0], view.offset[1], view.angle, view.flip, w, h, dpr, sh.axes, L.dense, sh.guides, L.bitting, L.depths, L.compact, L.factorX, sh.butee, L.affichage];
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
    const affR = latest.current.affichage ?? AFFICHAGE_DEFAUT;
    annotations.forEach(([a, b], i) => {
      const [x1, y1] = toScreen(view, a);
      const [x2, y2] = toScreen(view, b);
      ctx.strokeStyle = ctx.fillStyle = latest.current.annotationColors?.[i] ?? '#ffd500';
      ctx.lineWidth = 2;
      if (affR.reperesCreux) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      // Position du creux (point rose) : sur le haut du repère — extrémité vers les dents (nord de l'écran), ou vers le
      // bas pour un creux du bord du bas (double profil, repère violet).
      const bas = latest.current.annotationColors?.[i] === '#b388ff';
      const [cx, cy] = (bas ? y1 > y2 : y1 < y2) ? [x1, y1] : [x2, y2];
      if (affR.pointsCreux) {
        ctx.save();
        ctx.fillStyle = CREUX_COLOR;
        ctx.beginPath();
        ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      // Numéro du repère et, si l'échelle est connue, sa profondeur en mm (distance au bas de la clé).
      const d = latest.current.depths ? (latest.current.depths[i] ?? null) : depthMm([a, b], axes);
      if (affR.profondeurs) ctx.fillText(d === null ? String(i + 1) : `${i + 1} · ${mm3(d)} mm`, x2 + 7, y2 - 2);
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
    // Poignées de l'outil saisi ou survolé (petits carrés, comme les bords d'une fenêtre).
    const active = edit.current?.target ?? hover.current;
    if (active) {
      const { pts: hp } = handlesOf(active, view);
      ctx.save();
      ctx.lineWidth = 1.5;
      for (const [hx, hy] of hp) {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = AXES_COLOR;
        ctx.fillRect(hx - 4.5, hy - 4.5, 9, 9);
        ctx.strokeRect(hx - 4.5, hy - 4.5, 9, 9);
      }
      ctx.restore();
    }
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
    const deps = [p.annotations, p.pts, p.annotationStart, p.axes, p.dense, p.guides, p.bitting, p.depths, p.aiPoints, p.aiAxis, p.butee, p.compact, p.factorX, p.mode, p.annotationColors, p.affichage];
    const same = deps.length === drawn.current.length && deps.every((v, i) => v === drawn.current[i]);
    drawn.current = deps;
    // Outil replacé : l'aperçu gardé jusqu'ici laisse la place aux données de l'application.
    if (edit.current?.committed && !same) edit.current = null;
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
      if (edit.current) {
        edit.current = null; // ni un déplacement d'outil
        schedule('overlay');
      }
      if (loupe.current) {
        loupe.current = null;
        schedule('overlay');
      }
    } else if (pointers.current.size === 1) {
      drag.current = { x, y, dragged: false };
      // Outil saisi (corps ou extrémité) : il sera déplacé ou étendu au glissement, au lieu de la photo.
      const target = hitTest(x, y, e.pointerType === 'touch' ? 16 : 8);
      if (target) {
        const L = latest.current;
        edit.current = {
          target,
          snap: { axes: L.axes, butee: L.butee ?? null, annotations: L.annotations, guides: L.guides ?? null },
          q0: toImage(effView(), x, y),
          preview: null,
        };
        schedule('overlay');
        return;
      }
      edit.current = null;
      // Mode de placement au doigt : la loupe s'ouvre (le doigt cache le creux visé).
      if (e.pointerType === 'touch' && p.mode !== 'pan') {
        loupe.current = { x, y };
        schedule('overlay');
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) {
      // Survol à la souris : poignées de l'outil sous le curseur et curseur de déplacement / d'étirement.
      if (e.pointerType !== 'mouse' || !p.source) return;
      const [hx, hy] = local(e);
      const t = hitTest(hx, hy, 8);
      if (!sameTarget(t, hover.current)) {
        hover.current = t;
        canvasRef.current!.style.cursor = cursorFor(t);
        schedule('overlay');
      }
      return;
    }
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
    const ed = edit.current;
    if (ed && !ed.committed) {
      // Outil saisi : aperçu de sa nouvelle place, dessiné ici seulement (rien n'est recalculé avant le relâcher).
      const q = toImage(effView(), x, y);
      ed.preview = applyDrag(ed.target, ed.snap, sub(q, ed.q0));
      schedule('overlay');
      return;
    }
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
    const ed = edit.current;
    if (ed && !ed.committed) {
      if (d?.dragged && ed.preview) {
        // Relâcher : la nouvelle place est validée (aperçu gardé jusqu'au rendu qui l'applique).
        ed.committed = true;
        p.onEdit?.(ed.preview.edit);
        schedule('overlay');
        return;
      }
      // Simple clic sur un outil : clic ordinaire (pose d'un repère, etc.).
      edit.current = null;
      schedule('overlay');
    }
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
    if (edit.current && !edit.current.committed) edit.current = null;
    if (loupe.current) {
      loupe.current = null;
    }
    schedule('overlay');
  };

  const onPointerLeave = () => {
    if (!hover.current) return;
    hover.current = null;
    if (canvasRef.current) canvasRef.current.style.cursor = cursorFor(null);
    schedule('overlay');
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
        onPointerLeave={onPointerLeave}
        onDoubleClick={p.onFit}
      />
    </div>
  );
}
