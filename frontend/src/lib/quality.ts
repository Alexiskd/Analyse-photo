/**
 * Outil 13 — contrôle qualité de la photo DANS LE NAVIGATEUR, dès l'aperçu (avant l'envoi), sur une copie réduite à
 * 320 px (quelques millisecondes) :
 * - netteté : variance du laplacien du gris ;
 * - éclairage : part de pixels sombres (< 40) et de reflets (> 245), luminosité moyenne ;
 * - bougé : rapport d'énergie des gradients horizontaux / verticaux (un flou de bougé efface une direction).
 * Seuils appris dans cleservia (avis « Netteté » / « Éclairage » du questionnaire), valeurs par défaut sinon.
 */
export interface SeuilsPhoto {
  /** Variance du laplacien minimale (photo nette). */
  nettete: number;
  /** Part maximale de pixels sombres / de reflets. */
  sombre: number;
  reflets: number;
  /** Rapport d'anisotropie des gradients au-delà duquel la photo est bougée. */
  bouge: number;
}

export const SEUILS_DEFAUT: SeuilsPhoto = { nettete: 60, sombre: 0.35, reflets: 0.04, bouge: 2.2 };

export interface QualitePhoto {
  nettete: number;
  sombre: number;
  reflets: number;
  luminosite: number;
  anisotropie: number;
  floue: boolean;
  bougee: boolean;
  tropSombre: boolean;
  tropReflets: boolean;
  ok: boolean;
  /** Conseils de reprise (vide si la photo est bonne). */
  conseils: string[];
  ms: number;
}

const EDGE = 320;

export function assessPhoto(src: ImageBitmap, seuils: SeuilsPhoto = SEUILS_DEFAUT): QualitePhoto | null {
  const t0 = performance.now();
  const k = Math.min(1, EDGE / Math.max(src.width, src.height));
  const w = Math.max(8, Math.round(src.width * k)), h = Math.max(8, Math.round(src.height * k));
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return null;
  ctx.drawImage(src, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const g = new Float32Array(w * h);
  let sum = 0, dark = 0, glare = 0;
  for (let i = 0, j = 0; j < g.length; i += 4, j++) {
    const v = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    g[j] = v;
    sum += v;
    if (v < 40) dark++;
    if (v > 245) glare++;
  }
  let lapSum = 0, lapSq = 0, gx2 = 0, gy2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
      lapSum += lap;
      lapSq += lap * lap;
      const dx = g[i + 1] - g[i - 1], dy = g[i + w] - g[i - w];
      gx2 += dx * dx;
      gy2 += dy * dy;
      n++;
    }
  }
  const mean = lapSum / n;
  const nettete = lapSq / n - mean * mean;
  const aniso = Math.max(gx2, gy2) / Math.max(1, Math.min(gx2, gy2));
  const total = w * h;
  const q: QualitePhoto = {
    nettete: Math.round(nettete * 10) / 10,
    sombre: Math.round((dark / total) * 1000) / 1000,
    reflets: Math.round((glare / total) * 1000) / 1000,
    luminosite: Math.round(sum / total),
    anisotropie: Math.round(aniso * 100) / 100,
    floue: nettete < seuils.nettete,
    bougee: aniso > seuils.bouge && nettete < seuils.nettete * 2,
    tropSombre: dark / total > seuils.sombre,
    tropReflets: glare / total > seuils.reflets,
    ok: true,
    conseils: [],
    ms: 0,
  };
  if (q.bougee) q.conseils.push('photo bougée : posez le téléphone ou appuyez les coudes, déclenchez sans bouger');
  else if (q.floue) q.conseils.push('photo floue : touchez la clé à l’écran pour faire la mise au point, rapprochez-vous un peu');
  if (q.tropSombre) q.conseils.push('trop sombre : ajoutez de la lumière (sans flash direct)');
  if (q.tropReflets) q.conseils.push('reflets : inclinez légèrement la lumière ou la clé, évitez le flash');
  q.ok = !q.conseils.length;
  q.ms = Math.round((performance.now() - t0) * 10) / 10;
  return q;
}
