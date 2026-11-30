/**
 * Outil « ombre / clé » : sépare, dans la zone repérée comme clé, l'ombre portée (due à l'éclairage, à l'orientation
 * et à l'inclinaison de la prise de vue) de la clé elle-même, pour que le bord de la lame — et donc la position et la
 * profondeur des creux — soit pris sur le métal et non sur l'ombre.
 *
 * Une ombre est le fond assombri : même teinte que le fond voisin (chromaticité), plus sombre (35 à 93 % de sa
 * luminosité), lisse (peu de texture, pas de reflet). Seuls ces pixels reliés au fond par d'autres pixels d'ombre
 * sont retirés (bande collée au bord de la clé) ; un reflet ou une zone sombre au milieu du métal reste dans la clé.
 */
export interface OmbreCle {
  /** Masque de la clé sans l'ombre (1 = clé). */
  mask: Uint8Array;
  /** Pixels d'ombre retirés (taille de travail). */
  ombrePx: number;
  /** Couleur du fond voisin de la clé (RVB) et luminosité. */
  fond: [number, number, number];
}

export interface OmbreOptions {
  /** Luminosité de l'ombre rapportée au fond voisin : [min, max]. */
  lum: [number, number];
  /** Écart de chromaticité maximal au fond (somme des écarts r, v, b normalisés). */
  chroma: number;
  /** Texture maximale (|gradient| sur le gris adouci) d'une ombre. */
  texture: number;
  /** Écart maximal d'assombrissement à celui de l'ombre (uniformité). */
  uniformite: number;
}
export const OMBRE_OPTIONS: OmbreOptions = { lum: [0.35, 0.93], chroma: 0.03, texture: 40, uniformite: 0.06 };

const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[s.length >> 1];
};

export function separerOmbre(
  mask: Uint8Array,
  R: Uint8Array,
  G: Uint8Array,
  B: Uint8Array,
  /** Gris adouci (médian) et son gradient |dx| + |dy|, taille de travail. */
  texture: Int32Array,
  w: number,
  h: number,
  opts: OmbreOptions = OMBRE_OPTIONS,
): OmbreCle {
  const n = w * h;
  // 1) Fond voisin de la clé : anneau de 3 à 10 px autour du masque.
  const dist = new Int16Array(n).fill(-1);
  const file: number[] = [];
  for (let i = 0; i < n; i++) if (mask[i]) (dist[i] = 0), file.push(i);
  for (let q = 0; q < file.length; q++) {
    const i = file[q];
    if (dist[i] >= 10) continue;
    const x = i % w, y = (i / w) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j < 0 || dist[j] >= 0) continue;
      dist[j] = dist[i] + 1;
      file.push(j);
    }
  }
  const rr: number[] = [], gg: number[] = [], bb: number[] = [];
  for (let i = 0; i < n; i++) if (dist[i] >= 3 && dist[i] <= 10) rr.push(R[i]), gg.push(G[i]), bb.push(B[i]);
  const fond: [number, number, number] = [median(rr), median(gg), median(bb)];
  const lumF = fond[0] + fond[1] + fond[2];
  if (lumF < 30) return { mask, ombrePx: 0, fond };
  const cf = [fond[0] / lumF, fond[1] / lumF, fond[2] / lumF];
  // Profondeur dans le masque (px depuis le fond) : le bord extérieur de l'ombre porte un fort gradient (transition
  // ombre / fond), la texture n'y est pas exigée sur les 4 premiers px.
  const prof = new Int16Array(n).fill(-1);
  const f2: number[] = [];
  for (let i = 0; i < n; i++) if (!mask[i]) (prof[i] = 0), f2.push(i);
  for (let q = 0; q < f2.length; q++) {
    const i = f2[q];
    if (prof[i] >= 6) continue;
    const x = i % w, y = (i / w) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j < 0 || prof[j] >= 0) continue;
      prof[j] = prof[i] + 1;
      f2.push(j);
    }
  }
  // 2) Pixels de la clé qui ressemblent à du fond assombri et lisse.
  const ombre = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    const bordExterieur = prof[i] >= 1 && prof[i] <= 4;
    const s = R[i] + G[i] + B[i];
    const k = s / lumF;
    if (k < opts.lum[0] || k > opts.lum[1] || s < 1) continue;
    const dc = Math.abs(R[i] / s - cf[0]) + Math.abs(G[i] / s - cf[1]) + Math.abs(B[i] / s - cf[2]);
    if (dc > opts.chroma || (!bordExterieur && texture[i] > opts.texture)) continue;
    ombre[i] = 1;
  }
  // 3) Ombre portée : pixels d'ombre reliés au fond (bord du masque) par d'autres pixels d'ombre, d'assombrissement
  // uniforme (une ombre assombrit le fond d'un facteur presque constant, le métal varie) et sur une bande de largeur
  // bornée (3 % du grand côté) : le métal gris d'une clé sur fond gris n'est pas pris pour de l'ombre.
  const kOf = (i: number) => (R[i] + G[i] + B[i]) / lumF;
  const graines: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!ombre[i]) continue;
    const x = i % w, y = (i / w) | 0;
    const auBord = (x > 0 && !mask[i - 1]) || (x < w - 1 && !mask[i + 1]) || (y > 0 && !mask[i - w]) || (y < h - 1 && !mask[i + w]);
    if (auBord) graines.push(i);
  }
  const retire = new Uint8Array(n);
  if (graines.length) {
    // Assombrissement de l'ombre : médiane sur les pixels d'ombre à 2-4 px du bord (hors transition).
    const ks: number[] = [];
    for (let i = 0; i < n; i++) if (ombre[i] && prof[i] >= 2 && prof[i] <= 4) ks.push(kOf(i));
    const k0 = median(ks.length ? ks : graines.map(kOf));
    const largeur = Math.max(6, Math.round(0.03 * Math.max(w, h)));
    const ok = (i: number) => ombre[i] && Math.abs(kOf(i) - k0) <= opts.uniformite;
    const d = new Int16Array(n).fill(-1);
    const pile: number[] = [];
    for (const i of graines) (retire[i] = 1), (d[i] = 0), pile.push(i);
    for (let q = 0; q < pile.length; q++) {
      const i = pile[q];
      if (d[i] >= largeur) continue;
      const x = i % w, y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && !retire[j] && ok(j)) (retire[j] = 1), (d[j] = d[i] + 1), pile.push(j);
      }
    }
  }
  const out = new Uint8Array(n);
  let ombrePx = 0;
  for (let i = 0; i < n; i++) {
    out[i] = mask[i] && !retire[i] ? 1 : 0;
    if (retire[i]) ombrePx++;
  }
  return { mask: out, ombrePx, fond };
}
