import { TextureFeatures, boxMean, fitClass } from './texture';
import { morph } from './bg-eraser';

/** Fenêtre d'apprentissage autour du point cliqué (rayon, pixels de travail). */
const PICK_RADIUS = 5;
/** Lissage des descripteurs (rayon) : une texture granuleuse se reconnaît à ses statistiques locales. */
const SMOOTH_RADIUS = 3;
/** Écart toléré à la texture cliquée : moyenne quadratique des écarts réduits des descripteurs. */
const TOLERANCE = 2.2;

/**
 * Filtre « supprimer une texture » : pour chaque point choisi par l'utilisateur, la texture (luminosité,
 * teinte, grain fin / large, cohérence, énergie) est apprise sur une petite fenêtre autour du point ;
 * tous les pixels de même texture sont marqués (masque 0/1 à la taille de travail), puis nettoyés
 * (ouverture morphologique) pour ne pas trouer la clé de pixels isolés.
 * @param picks points cliqués, en coordonnées de travail
 */
export function textureRemovalMask(f: TextureFeatures, w: number, h: number, picks: Array<[number, number]>): Uint8Array {
  const out = new Uint8Array(w * h);
  const { dims } = f;
  // Descripteurs lissés : moyenne locale de chaque descripteur.
  const data = new Float32Array(f.data.length);
  const plane = new Float32Array(w * h);
  for (let k = 0; k < dims; k++) {
    for (let i = 0; i < w * h; i++) plane[i] = f.data[i * dims + k];
    const m = boxMean(plane, w, h, SMOOTH_RADIUS);
    for (let i = 0; i < w * h; i++) data[i * dims + k] = m[i];
  }
  const sf: TextureFeatures = { dims, data, names: f.names };
  for (const [px, py] of picks) {
    const cx = Math.round(px), cy = Math.round(py);
    if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
    const idx: number[] = [];
    for (let y = Math.max(0, cy - PICK_RADIUS); y <= Math.min(h - 1, cy + PICK_RADIUS); y++)
      for (let x = Math.max(0, cx - PICK_RADIUS); x <= Math.min(w - 1, cx + PICK_RADIUS); x++) idx.push(y * w + x);
    const { mu, sd } = fitClass(sf, idx);
    const lim = TOLERANCE * TOLERANCE * dims;
    for (let i = 0; i < w * h; i++) {
      if (out[i]) continue;
      let d = 0;
      for (let k = 0; k < dims; k++) {
        const z = (data[i * dims + k] - mu[k]) / sd[k];
        d += z * z;
        if (d > lim) break;
      }
      if (d <= lim) out[i] = 1;
    }
  }
  return morph(morph(out, w, h, 1, false), w, h, 1, true);
}
