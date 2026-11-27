/**
 * Détourage de secours « fond uni clair » : photo de catalogue ou scan (clé grise, argentée ou brillante sur fond blanc,
 * sans ombre). La gomme par modèle de couleur échoue quand le métal a la couleur du fond (masque en miettes). Ici, le
 * fond est ce qui est relié au bord de la photo et proche de la couleur du bord (remplissage par diffusion) ; la clé est
 * le reste. Les poches de fond enfermées assez grandes (trou d'anneau) redeviennent du fond.
 */
import { Gray } from '../mesure/vision';

export interface FloodReport {
  /** false si le fond n'est pas uni et clair (bord de la photo trop varié ou sombre). */
  applicable: boolean;
  /** Couleur (gris) médiane du bord et tolérance utilisée. */
  fond?: number;
  tolerance?: number;
  /** Part de la plus grande composante dans le premier plan (1 = une seule pièce). */
  cohesion?: number;
  /** Part de la photo couverte par la clé. */
  surface?: number;
  /** Pixels de fond « intermédiaires » (ombre douce, dégradé) rapportés au périmètre de la clé. */
  bande?: number;
  /**
   * Fond de studio (blanc uniforme, sans ombre ni dégradé, clé d'une seule pièce) : ce masque suffit, la gomme par
   * coupe minimale (la plus lente du détourage) peut être sautée.
   */
  rapide?: boolean;
}

export function borderFloodMask(channels: [Uint8Array, Uint8Array, Uint8Array], gray: Gray): { mask: Uint8Array | null; report: FloodReport; /** Trous d'anneau rendus au fond (1 = trou). */ trous?: Uint8Array } {
  const { width: w, height: h } = gray;
  const [R, G, B] = channels;
  const border: number[] = [];
  const at = (x: number, y: number) => y * w + x;
  for (let x = 0; x < w; x += 2) border.push(at(x, 0), at(x, h - 1));
  for (let y = 0; y < h; y += 2) border.push(at(0, y), at(w - 1, y));
  const gv = border.map((i) => gray.data[i]).sort((a, b) => a - b);
  const med = gv[gv.length >> 1];
  // Bord de photo : au moins 70 % des pixels du bord proches de la médiane (la clé peut toucher le bord).
  const near = gv.filter((v) => Math.abs(v - med) <= 10).length / gv.length;
  if (med < 170 || near < 0.7) return { mask: null, report: { applicable: false, fond: med } };
  const dev = gv.filter((v) => Math.abs(v - med) <= 10).map((v) => Math.abs(v - med)).sort((a, b) => a - b);
  const mad = dev[Math.floor(dev.length * 0.9)] ?? 2;
  const tol = Math.max(14, Math.min(40, 3 * mad + 10));
  const rm = median(border.map((i) => R[i])), gm = median(border.map((i) => G[i])), bm = median(border.map((i) => B[i]));
  const isBg = (i: number) => Math.abs(R[i] - rm) + Math.abs(G[i] - gm) + Math.abs(B[i] - bm) <= 2.2 * tol && Math.abs(gray.data[i] - med) <= tol;
  const bg = new Uint8Array(w * h);
  const stack: number[] = [];
  for (const i of border) if (!bg[i] && isBg(i)) { bg[i] = 1; stack.push(i); }
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % w, y = (p - x) / w;
    const visit = (q: number) => { if (!bg[q] && isBg(q)) { bg[q] = 1; stack.push(q); } };
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (y > 0) visit(p - w);
    if (y < h - 1) visit(p + w);
  }
  // Premier plan = tout ce qui n'est pas le fond relié au bord ; on garde la plus grande composante.
  const fg = new Uint8Array(w * h);
  for (let i = 0; i < fg.length; i++) fg[i] = bg[i] ? 0 : 1;
  const lab = new Int32Array(w * h);
  let best = 0, bestArea = 0, total = 0, k = 0;
  for (let i = 0; i < fg.length; i++) {
    if (!fg[i] || lab[i]) continue;
    k++;
    let a = 0;
    lab[i] = k; stack.push(i);
    while (stack.length) {
      const p = stack.pop()!; a++;
      const x = p % w, y = (p - x) / w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) if (q >= 0 && fg[q] && !lab[q]) { lab[q] = k; stack.push(q); }
    }
    total += a;
    if (a > bestArea) { bestArea = a; best = k; }
  }
  if (!best || bestArea < 0.002 * w * h) return { mask: null, report: { applicable: false, fond: med, tolerance: tol } };
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = lab[i] === best ? 1 : 0;
  // Poches enfermées couleur de fond : un trou d'anneau (1,5 % à 12 % de la clé) redevient du fond ; une poche plus
  // grande est du métal brillant de la couleur du fond (tête ronde polie) et reste de la clé.
  const seen = new Uint8Array(w * h);
  const trous = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i] || !isBg(i)) continue;
    const pocket: number[] = [];
    seen[i] = 1; stack.push(i);
    while (stack.length) {
      const p = stack.pop()!; pocket.push(p);
      const x = p % w, y = (p - x) / w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) if (q >= 0 && mask[q] && !seen[q] && isBg(q)) { seen[q] = 1; stack.push(q); }
    }
    if (pocket.length >= 0.015 * bestArea && pocket.length <= 0.12 * bestArea) for (const p of pocket) { mask[p] = 0; trous[p] = 1; }
  }
  // Fond de studio ? Périmètre de la clé et bande de fond intermédiaire (ombre douce = bande épaisse).
  let perimeter = 0, band = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (mask[i]) {
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) perimeter++;
      } else if (bg[i] && Math.abs(gray.data[i] - med) > 6) band++;
    }
  const share = bestArea / total, surface = bestArea / (w * h), bande = perimeter ? band / perimeter : 99;
  const rapide = med >= 235 && near >= 0.9 && share >= 0.97 && surface >= 0.01 && surface <= 0.7 && bande <= 2.5;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return { mask, trous, report: { applicable: true, fond: med, tolerance: tol, cohesion: r3(share), surface: r3(surface), bande: r3(bande), rapide } };
}

function median(v: number[]) {
  const s = [...v].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** Part de la plus grande composante (8-connexe) dans un masque : 1 = d'une seule pièce, faible = en miettes. */
export function cohesion(mask: Uint8Array, w: number, h: number): { share: number; area: number } {
  const lab = new Uint8Array(mask.length);
  const stack: number[] = [];
  let best = 0, total = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || lab[i]) continue;
    let a = 0;
    lab[i] = 1; stack.push(i);
    while (stack.length) {
      const p = stack.pop()!; a++;
      const x = p % w, y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const q = yy * w + xx;
        if (mask[q] && !lab[q]) { lab[q] = 1; stack.push(q); }
      }
    }
    total += a;
    best = Math.max(best, a);
  }
  return { share: total ? best / total : 0, area: best };
}
