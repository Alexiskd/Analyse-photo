/**
 * Moteur de suppression de couleur : retire du détourage les pixels proches d'une couleur choisie sur la photo.
 *
 * 1. Couleur de référence : médiane CIELAB d'une fenêtre 9×9 autour du point choisi ; sa dispersion (écart
 *    médian ΔE00 dans la fenêtre) élargit la tolérance pour les fonds texturés (papier, bois, tissu).
 * 2. Distance de chaque pixel : CIEDE2000 (proche de la perception humaine), ou « teinte seule » (luminance
 *    ignorée : l'ombre et les reflets d'une même couleur sont retirés avec elle). Calculée par table sur
 *    32 768 couleurs (RVB 5 bits) : rapide même sur une photo de plusieurs mégapixels.
 * 3. Poids de retrait : 1 sous la tolérance, dégradé linéaire sur la largeur du bord adouci, 0 au-delà.
 * 4. Mode « partout » (toute la photo) ou « zone touchée » (remplissage depuis le point, 8-connexe).
 * Les sélections s'empilent : alpha = alpha × (1 − poids) pour chacune, dans l'ordre.
 */
import { Point } from './analysis.types';

export interface ColorPick {
  point: Point;
  /** Tolérance ΔE00 (2 à 60). */
  tolerance: number;
  /** Largeur du bord adouci en ΔE00 (0 à 30). */
  feather: number;
  mode: 'global' | 'contigu';
  /** Teinte seule : luminance ignorée (ombres et reflets de la même couleur retirés). */
  chromaOnly: boolean;
}

export interface ColorSample {
  hex: string;
  rgb: [number, number, number];
  lab: [number, number, number];
  /** Dispersion ΔE00 de la couleur autour du point (texture du fond). */
  spread: number;
}

type Lab = [number, number, number];

const srgbToLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const LIN = Array.from({ length: 256 }, (_, i) => srgbToLinear(i));

/** sRGB (0-255) → CIELAB (D65). */
export function rgbToLab(r: number, g: number, b: number): Lab {
  const R = LIN[r], G = LIN[g], B = LIN[b];
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;

/** Écart de couleur CIEDE2000. */
export function deltaE00(l1: Lab, l2: Lab): number {
  const [L1, a1, b1] = l1, [L2, a2, b2] = l2;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const h1p = C1p === 0 ? 0 : (deg(Math.atan2(b1, a1p)) + 360) % 360;
  const h2p = C2p === 0 ? 0 : (deg(Math.atan2(b2, a2p)) + 360) % 360;
  const dLp = L2 - L1, dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dhp / 2));
  const Lmp = (L1 + L2) / 2, Cmp = (C1p + C2p) / 2;
  let hmp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hmp += h1p + h2p < 360 ? 360 : -360;
    hmp /= 2;
  }
  const T = 1 - 0.17 * Math.cos(rad(hmp - 30)) + 0.24 * Math.cos(rad(2 * hmp)) + 0.32 * Math.cos(rad(3 * hmp + 6)) - 0.2 * Math.cos(rad(4 * hmp - 63));
  const dTheta = 30 * Math.exp(-(((hmp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lmp - 50) ** 2) / Math.sqrt(20 + (Lmp - 50) ** 2);
  const Sc = 1 + 0.045 * Cmp, Sh = 1 + 0.015 * Cmp * T;
  const Rt = -Math.sin(rad(2 * dTheta)) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
};
const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');

/** Couleur de référence au point : médiane 9×9 (CIELAB et RVB) et dispersion ΔE00. */
export function sampleColor(rgb: Uint8Array, w: number, h: number, [px, py]: Point, radius = 4): ColorSample {
  const cx = Math.round(px), cy = Math.round(py);
  const rs: number[] = [], gs: number[] = [], bs: number[] = [], labs: Lab[] = [];
  for (let y = Math.max(0, cy - radius); y <= Math.min(h - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(w - 1, cx + radius); x++) {
      const i = (y * w + x) * 3;
      rs.push(rgb[i]);
      gs.push(rgb[i + 1]);
      bs.push(rgb[i + 2]);
      labs.push(rgbToLab(rgb[i], rgb[i + 1], rgb[i + 2]));
    }
  }
  const lab: Lab = [median(labs.map((l) => l[0])), median(labs.map((l) => l[1])), median(labs.map((l) => l[2]))];
  const r = median(rs), g = median(gs), b = median(bs);
  return { hex: `#${hex2(r)}${hex2(g)}${hex2(b)}`, rgb: [r, g, b], lab, spread: median(labs.map((l) => deltaE00(l, lab))) };
}

/** Table des distances ΔE00 à la référence pour les 32 768 couleurs RVB 5 bits. */
function distanceTable(ref: Lab, chromaOnly: boolean): Float32Array {
  const t = new Float32Array(32768);
  for (let r = 0; r < 32; r++) {
    for (let g = 0; g < 32; g++) {
      for (let b = 0; b < 32; b++) {
        const lab = rgbToLab((r << 3) | 4, (g << 3) | 4, (b << 3) | 4);
        if (chromaOnly) lab[0] = ref[0];
        t[(r << 10) | (g << 5) | b] = deltaE00(lab, ref);
      }
    }
  }
  return t;
}

/**
 * Poids de retrait (0-255) de chaque pixel pour une sélection.
 * removedPx : pixels retirés à plus de moitié.
 */
export function colorRemovalWeights(rgb: Uint8Array, w: number, h: number, pick: ColorPick): { weight: Uint8Array; sample: ColorSample; removedPx: number } {
  const sample = sampleColor(rgb, w, h, pick.point);
  const table = distanceTable(sample.lab, pick.chromaOnly);
  // Tolérance élargie par la texture locale (au plus +10 ΔE).
  const tol = pick.tolerance + Math.min(10, 1.5 * sample.spread);
  const feather = Math.max(0, pick.feather);
  const n = w * h;
  const weightOf = (i: number) => {
    const d = table[((rgb[3 * i] >> 3) << 10) | ((rgb[3 * i + 1] >> 3) << 5) | (rgb[3 * i + 2] >> 3)];
    if (d <= tol) return 255;
    if (feather === 0 || d >= tol + feather) return 0;
    return Math.round((255 * (tol + feather - d)) / feather);
  };
  const weight = new Uint8Array(n);
  if (pick.mode === 'global') {
    for (let i = 0; i < n; i++) weight[i] = weightOf(i);
  } else {
    // Zone touchée : remplissage 8-connexe depuis le point, à travers les pixels de poids > 0.
    const sx = Math.min(w - 1, Math.max(0, Math.round(pick.point[0])));
    const sy = Math.min(h - 1, Math.max(0, Math.round(pick.point[1])));
    const seen = new Uint8Array(n);
    const stack = new Int32Array(n);
    let top = 0;
    const start = sy * w + sx;
    seen[start] = 1;
    stack[top++] = start;
    weight[start] = Math.max(1, weightOf(start));
    while (top) {
      const p = stack[--top];
      const x = p % w, y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w || (dx === 0 && dy === 0)) continue;
          const q = yy * w + xx;
          if (seen[q]) continue;
          seen[q] = 1;
          const wq = weightOf(q);
          if (!wq) continue;
          weight[q] = wq;
          // Le remplissage ne traverse que le cœur de la couleur, pas le bord adouci.
          if (wq === 255) stack[top++] = q;
        }
      }
    }
  }
  let removedPx = 0;
  for (let i = 0; i < n; i++) if (weight[i] >= 128) removedPx++;
  return { weight, sample, removedPx };
}

/** Applique les sélections à un masque alpha (copie) ; renvoie aussi les pixels retirés par la dernière. */
export function applyColorRemovals(alpha: Uint8Array, rgb: Uint8Array, w: number, h: number, picks: ColorPick[]): { alpha: Uint8Array; lastRemovedPx: number } {
  const out = alpha.slice();
  let lastRemovedPx = 0;
  for (const pick of picks) {
    const { weight } = colorRemovalWeights(rgb, w, h, pick);
    let removed = 0;
    for (let i = 0; i < out.length; i++) {
      if (!weight[i]) continue;
      const before = out[i];
      out[i] = Math.round((before * (255 - weight[i])) / 255);
      if (before >= 128 && out[i] < 128) removed++;
    }
    lastRemovedPx = removed;
  }
  return { alpha: out, lastRemovedPx };
}

/** Validation d'une sélection reçue de l'interface (valeurs bornées, défauts). */
export function parseColorPick(body: Record<string, unknown>, width: number, height: number): ColorPick | null {
  const p = body?.point;
  if (!Array.isArray(p) || p.length !== 2 || !p.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  if (p[0] < 0 || p[1] < 0 || p[0] >= width || p[1] >= height) return null;
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  return {
    point: [p[0], p[1]],
    tolerance: num(body.tolerance, 12, 2, 60),
    feather: num(body.feather, 4, 0, 30),
    mode: body.mode === 'contigu' ? 'contigu' : 'global',
    chromaOnly: body.chromaOnly === true,
  };
}
