/**
 * Complément du détourage par les contours : sur un fond clair, le métal brillant (tête ronde, reflets) a presque la
 * couleur du fond et la gomme le classe en fond — la tête disparaît, seuls ses bords ombrés restent. Le contour de la
 * clé, lui, reste visible : les bords (Canny à seuils bas) collés au masque forment une barrière fermée ; tout ce qui
 * est enfermé par cette barrière autour de la clé redevient de la clé.
 *
 * Garde-fous (fonds encombrés) : recherche limitée à la boîte de la clé élargie, zone ajoutée reliée à la clé, pas plus
 * de 3 × la surface déjà détourée (une tête ronde perdue pèse vite 2 × la lame restante), peu de bords hors de la clé, et rien qui touche le bord de la zone de recherche.
 *
 * Texte ou filigrane posé sur la photo (image de banque d'images, tampon, étiquette) : ses lettres pâles, pleines de
 * petits contours, se referment en pâtés accrochés au flanc de la clé — ce n'est pas du métal. Une zone ajoutée est
 * écartée quand elle réunit les trois signes : elle ne tient à la clé que par un bout (moins du quart de son pourtour),
 * son pourtour libre est presque partout aussi pâle que le fond, et elle est remplie de contours. Une tête brillante
 * perdue ne réunit pas ces signes (pourtour marqué par endroits, intérieur lisse).
 */
import { Gray, canny, medianBlur5 } from '../mesure/vision';

export interface EdgeCompleteReport {
  /** Pixels ajoutés au masque. */
  addedPx: number;
  /** false si la complétion a été refusée par un garde-fou (raison dans `reason`). */
  applied: boolean;
  reason?: string;
  /** Pixels de texte ou de filigrane accrochés à la clé, écartés du complément. */
  filigranePx?: number;
}

/** Zone ajoutée tenue pour du texte ou un filigrane : les trois seuils doivent être franchis. */
export const FILIGRANE = { contactMax: 0.25, pourtourMarqueMax: 0.1, contoursMin: 0.12, contraste: 30, aireMin: 40 };

/** Dilatation (dilate = true) ou érosion d'un masque 0/1 par un carré de rayon r (séparable). */
function morph(src: Uint8Array, w: number, h: number, r: number, dilate: boolean): Uint8Array {
  const tmp = new Uint8Array(src.length), out = new Uint8Array(src.length);
  const hit = dilate ? 1 : 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) if ((src[y * w + k] ? 1 : 0) === hit) { v = hit; break; }
      tmp[y * w + x] = v;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) if (tmp[k * w + x] === hit) { v = hit; break; }
      out[y * w + x] = v;
    }
  return out;
}

export function completeFromEdges(mask: Uint8Array, gray: Gray, opts: { low?: number; high?: number; maxGrowth?: number; maxEdgeDensity?: number } = {}): EdgeCompleteReport {
  const { width: w, height: h } = gray;
  let area = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    area++;
    const x = i % w, y = (i - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (area < 50) return { addedPx: 0, applied: false, reason: 'masque vide' };
  // Zone de recherche : boîte de la clé élargie de 60 % de sa plus grande dimension (la tête perdue peut dépasser).
  const pad = Math.round(0.6 * Math.max(x1 - x0, y1 - y0)) + 4;
  const rx0 = Math.max(0, x0 - pad), ry0 = Math.max(0, y0 - pad), rx1 = Math.min(w - 1, x1 + pad), ry1 = Math.min(h - 1, y1 + pad);
  const rw = rx1 - rx0 + 1, rh = ry1 - ry0 + 1;
  const sub: Gray = { data: new Uint8Array(rw * rh), width: rw, height: rh };
  const m = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) {
      sub.data[y * rw + x] = gray.data[(y + ry0) * w + x + rx0];
      m[y * rw + x] = mask[(y + ry0) * w + x + rx0] ? 1 : 0;
    }
  const edges = canny(medianBlur5(sub), opts.low ?? 8, opts.high ?? 20);
  // Fond encombré (beaucoup de bords hors de la clé) : la barrière fermerait n'importe quoi → pas de complément.
  let ext = 0, extEdges = 0;
  for (let i = 0; i < m.length; i++)
    if (!m[i]) {
      ext++;
      if (edges[i]) extEdges++;
    }
  if (ext && extEdges / ext > (opts.maxEdgeDensity ?? 0.06)) return { addedPx: 0, applied: false, reason: `fond trop chargé (${Math.round((extEdges / ext) * 100)} % de bords)` };
  // Barrière : bords + masque, épaissis de 2 px (contours ouverts d'un pixel refermés).
  const bar0 = new Uint8Array(rw * rh);
  for (let i = 0; i < bar0.length; i++) bar0[i] = edges[i] || m[i] ? 1 : 0;
  const bar = morph(bar0, rw, rh, 2, true);
  // Extérieur : remplissage depuis le bord de la zone sur ce qui n'est pas barrière.
  const out = new Uint8Array(rw * rh);
  const stack: number[] = [];
  const push = (i: number) => {
    if (!out[i] && !bar[i]) {
      out[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < rw; x++) {
    push(x);
    push((rh - 1) * rw + x);
  }
  for (let y = 0; y < rh; y++) {
    push(y * rw);
    push(y * rw + rw - 1);
  }
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % rw, y = (p - x) / rw;
    if (x > 0) push(p - 1);
    if (x < rw - 1) push(p + 1);
    if (y > 0) push(p - rw);
    if (y < rh - 1) push(p + rw);
  }
  // Intérieur = ni extérieur ; la dilatation de la barrière est rendue (érosion de 2 px), le masque d'origine gardé.
  const inside = new Uint8Array(rw * rh);
  for (let i = 0; i < inside.length; i++) inside[i] = out[i] ? 0 : 1;
  const filled = morph(inside, rw, rh, 2, false);
  for (let i = 0; i < filled.length; i++) if (m[i]) filled[i] = 1;
  // Seule la partie reliée à la clé (8-connexe) est gardée.
  const keep = new Uint8Array(rw * rh);
  for (let i = 0; i < m.length; i++)
    if (m[i] && !keep[i]) {
      keep[i] = 1;
      stack.push(i);
    }
  let touches = false;
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % rw, y = (p - x) / rw;
    if ((x === 0 || y === 0 || x === rw - 1 || y === rh - 1) && !m[p]) touches = true;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= rw || yy >= rh) continue;
        const q = yy * rw + xx;
        if (filled[q] && !keep[q]) {
          keep[q] = 1;
          stack.push(q);
        }
      }
  }
  // Ouverture (rayon 2) de la seule zone ajoutée : le liseré d'un pixel autour du masque, les angles rentrants et le
  // fond des creux étroits (fermés par la barrière épaissie) disparaissent ; une vraie partie perdue (tête) reste.
  const add0 = new Uint8Array(rw * rh);
  for (let i = 0; i < keep.length; i++) add0[i] = keep[i] && !m[i] ? 1 : 0;
  const opened = morph(morph(add0, rw, rh, 2, false), rw, rh, 2, true);
  let added = 0;
  for (let i = 0; i < keep.length; i++) {
    keep[i] = m[i] || (add0[i] && opened[i]) ? 1 : 0;
    if (keep[i] && !m[i]) added++;
  }
  // Texte ou filigrane accroché à la clé : zones ajoutées écartées (voir l'en-tête).
  const filigranePx = touches ? 0 : retirerFiligrane(keep, m, edges, sub, rw, rh);
  added -= filigranePx;
  if (!added) return { addedPx: 0, applied: false, reason: filigranePx ? 'texte ou filigrane seulement' : 'rien à compléter', ...(filigranePx ? { filigranePx } : {}) };
  if (touches) return { addedPx: 0, applied: false, reason: 'contour ouvert (zone ajoutée jusqu’au bord de la recherche)' };
  if (added > (opts.maxGrowth ?? 3) * area) return { addedPx: 0, applied: false, reason: `ajout trop grand (${added} px pour ${area})` };
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) if (keep[y * rw + x]) mask[(y + ry0) * w + x + rx0] = 1;
  return { addedPx: added, applied: true, ...(filigranePx ? { filigranePx } : {}) };
}

/**
 * Retire de `keep` les zones ajoutées (hors du masque d'origine `m`) qui ont les trois signes d'un texte ou d'un
 * filigrane ; rend le nombre de pixels retirés.
 */
function retirerFiligrane(keep: Uint8Array, m: Uint8Array, edges: Uint8Array, sub: Gray, rw: number, rh: number): number {
  // Fond : médiane des gris hors de la clé et de ses ajouts.
  const hist = new Uint32Array(256);
  let nf = 0;
  for (let i = 0; i < keep.length; i++)
    if (!keep[i]) {
      hist[sub.data[i]]++;
      nf++;
    }
  let fond = 255;
  for (let v = 0, c = 0; v < 256; v++) {
    c += hist[v];
    if (c * 2 >= nf) {
      fond = v;
      break;
    }
  }
  const vu = new Uint8Array(rw * rh);
  const pile: number[] = [];
  let retire = 0;
  for (let i0 = 0; i0 < keep.length; i0++) {
    if (!keep[i0] || m[i0] || vu[i0]) continue;
    const zone: number[] = [];
    let contact = 0, libre = 0, marque = 0, contours = 0;
    vu[i0] = 1;
    pile.push(i0);
    while (pile.length) {
      const p = pile.pop()!;
      zone.push(p);
      if (edges[p]) contours++;
      const x = p % rw, y = (p - x) / rw;
      let touche = false, dehors = false;
      for (let d = 0; d < 4; d++) {
        const xx = x + (d === 0 ? 1 : d === 1 ? -1 : 0), yy = y + (d === 2 ? 1 : d === 3 ? -1 : 0);
        if (xx < 0 || yy < 0 || xx >= rw || yy >= rh) {
          dehors = true;
          continue;
        }
        const q = yy * rw + xx;
        if (m[q]) touche = true;
        else if (!keep[q]) dehors = true;
        else if (!vu[q]) {
          vu[q] = 1;
          pile.push(q);
        }
      }
      if (touche) contact++;
      if (dehors) {
        libre++;
        // Pourtour marqué : un gris nettement différent du fond à 2 px près.
        let mx = 0;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < rw && yy < rh) mx = Math.max(mx, Math.abs(sub.data[yy * rw + xx] - fond));
          }
        if (mx >= FILIGRANE.contraste) marque++;
      }
    }
    if (zone.length < FILIGRANE.aireMin || !libre) continue;
    const texte = contact / (contact + libre) < FILIGRANE.contactMax && marque / libre < FILIGRANE.pourtourMarqueMax && contours / zone.length > FILIGRANE.contoursMin;
    if (!texte) continue;
    for (const p of zone) keep[p] = 0;
    retire += zone.length;
  }
  return retire;
}
