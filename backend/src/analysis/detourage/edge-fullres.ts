/**
 * Détourage plus précis : le masque calculé à la taille de travail (1 200 px) puis agrandi a un bord flou et en
 * escalier. Ici, seule la bande du bord est reprise à la pleine résolution de la photo : pour chaque pixel de la bande,
 * niveau de gris moyen du métal (alpha plein) et du fond (alpha nul) dans un voisinage, puis alpha = position du pixel
 * entre les deux (bord au sous-pixel, anticrénelé). Le reste du masque ne change pas.
 */
export function refineEdgesFullRes(alpha: Uint8Array, rgb: Uint8Array, width: number, height: number, scale: number): number {
  const n = width * height;
  if (alpha.length !== n || rgb.length !== n * 3) return 0;
  const gray = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 3) gray[i] = 0.299 * rgb[j] + 0.587 * rgb[j + 1] + 0.114 * rgb[j + 2];
  // Largeur de la bande : environ un pixel de travail agrandi, de chaque côté.
  const band = Math.max(2, Math.min(8, Math.ceil(1.5 / Math.max(0.05, scale))));
  // Voisinage assez large pour sortir de la bande des deux côtés (métal plein et fond franc).
  const r = 4 * band + 2;
  const src = alpha.slice();
  const isEdge = (i: number) => src[i] > 8 && src[i] < 247;
  // Bande : pixels intermédiaires, élargis de « band » pixels (le bord agrandi peut être net mais mal placé).
  const inBand = new Uint8Array(n);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const hard = x > 0 && (src[i] >= 128) !== (src[i - 1] >= 128);
      const hardY = y > 0 && (src[i] >= 128) !== (src[i - width] >= 128);
      if (!isEdge(i) && !hard && !hardY) continue;
      for (let dy = -band; dy <= band; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        const row = yy * width;
        for (let dx = -band; dx <= band; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < width) inBand[row + xx] = 1;
        }
      }
    }
  }
  let changed = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!inBand[i]) continue;
      let sf = 0, nf = 0, sb = 0, nb = 0;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        const row = yy * width;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const k = row + xx;
          if (inBand[k]) continue;
          if (src[k] >= 247) (sf += gray[k]), nf++;
          else if (src[k] <= 8) (sb += gray[k]), nb++;
        }
      }
      if (nf < 3 || nb < 3) continue;
      const mf = sf / nf, mb = sb / nb;
      // Métal et fond trop proches : le contraste ne décide pas, le masque agrandi est gardé.
      if (Math.abs(mf - mb) < 12) continue;
      const t = Math.max(0, Math.min(1, (gray[i] - mb) / (mf - mb)));
      // Pixel déjà plein (ou vide) dans le masque agrandi : basculé seulement si le contraste le dit nettement
      // (une rainure sombre ou un reflet près du bord ne creuse pas d'encoche).
      if (src[i] >= 247 && t >= 0.5) continue;
      if (src[i] <= 8 && t <= 0.5) continue;
      const a = Math.round(t * 255);
      if (a !== src[i]) {
        alpha[i] = a;
        changed++;
      }
    }
  }
  return changed;
}
