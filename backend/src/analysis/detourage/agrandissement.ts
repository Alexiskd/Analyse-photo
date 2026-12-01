/**
 * Agrandissement interne de la zone de la clé (sans API, sans service extérieur) : la photo est recadrée autour de la
 * clé trouvée par le premier repérage, puis cette zone seule est agrandie avant tous les autres outils. Le repérage
 * (contours, écart au fond, outil ombre / clé) est ensuite refait sur la zone agrandie : la lame occupe alors toute la
 * taille de travail, son bord et ses creux sont lus avec 2 à 4 fois plus de pixels, et l'ombre portée est séparée du
 * métal à cette résolution.
 *
 * Agrandissement choisi pour garder la différence clé / ombre :
 *  - Lanczos 3 (interpolation fidèle, n'invente pas de détail, contrairement à une IA) ;
 *  - netteté appliquée seulement sur les bords francs (m1 = 0 : les zones lisses ne sont pas accentuées) : le bord net
 *    du métal ressort, alors que l'ombre — fond assombri, lisse, à bord flou (pénombre) — reste lisse et floue, donc
 *    reconnue comme ombre par l'outil ombre / clé (texture faible, même teinte que le fond).
 */
import sharp from 'sharp';

export type MoteurAgrandissement = 'interne' | 'aucun';

/** Cadre de la clé dans la photo (px), marge comprise. */
export interface Cadre {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Grand côté visé après agrandissement et facteur maximal. */
export const AGRANDI_COTE = Number(process.env.AGRANDI_COTE ?? 2400);
export const AGRANDI_MAX = 4;

/**
 * Cadre de la clé : rectangle englobant de sa composante (pixels de travail ramenés à la photo), avec une marge de
 * 10 % (au moins 16 px) de chaque côté, borné à la photo.
 */
export function cadreCle(labels: Int32Array, wW: number, hW: number, scale: number, id: number, width: number, height: number): Cadre | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < hW; y++)
    for (let x = 0; x < wW; x++)
      if (labels[y * wW + x] === id) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
  if (!Number.isFinite(x0)) return null;
  const s = scale > 0 ? scale : 1;
  const [ax, ay, bx, by] = [x0 / s, y0 / s, (x1 + 1) / s, (y1 + 1) / s];
  const m = Math.max(16, 0.1 * Math.max(bx - ax, by - ay));
  const x = Math.max(0, Math.floor(ax - m)), y = Math.max(0, Math.floor(ay - m));
  const w = Math.min(width, Math.ceil(bx + m)) - x, h = Math.min(height, Math.ceil(by + m)) - y;
  return w > 8 && h > 8 ? { x, y, w, h } : null;
}

/** Facteur d'agrandissement du cadre : grand côté amené à AGRANDI_COTE, entre 1 et 4 (pas d'agrandissement sous 1,15). */
export function facteurAgrandissement(w: number, h: number): number {
  const k = Math.min(AGRANDI_MAX, AGRANDI_COTE / Math.max(w, h));
  return k < 1.15 ? 1 : k;
}

/**
 * Recadre la photo sur la clé puis agrandit la zone. Renvoie la photo aux nouvelles dimensions, le facteur et le moteur.
 * Le masque n'est pas agrandi : le repérage est refait sur la zone agrandie (bord et ombre lus à cette résolution).
 */
export async function cadrerEtAgrandir(
  rgb: Uint8Array,
  width: number,
  height: number,
  cadre: Cadre,
): Promise<{ rgb: Uint8Array; width: number; height: number; facteur: number; moteur: MoteurAgrandissement }> {
  const k = facteurAgrandissement(cadre.w, cadre.h);
  const W = Math.max(1, Math.round(cadre.w * k)), H = Math.max(1, Math.round(cadre.h * k));
  const zone = () =>
    sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), { raw: { width, height, channels: 3 } }).extract({ left: cadre.x, top: cadre.y, width: cadre.w, height: cadre.h });
  const moteur: MoteurAgrandissement = k > 1 ? 'interne' : 'aucun';
  let p = zone();
  // Netteté des bords francs seulement (m1 = 0) : métal net, ombre et fond lisses.
  if (k > 1) p = p.resize(W, H, { fit: 'fill', kernel: 'lanczos3' }).sharpen({ sigma: Math.min(2, 0.6 * k), m1: 0, m2: 2 });
  const rgbOut = await p.raw().toBuffer();
  return {
    rgb: new Uint8Array(rgbOut.buffer, rgbOut.byteOffset, rgbOut.length),
    width: k > 1 ? W : cadre.w,
    height: k > 1 ? H : cadre.h,
    facteur: Math.round(k * 1000) / 1000,
    moteur,
  };
}
