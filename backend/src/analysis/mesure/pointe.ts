/**
 * Outil 5 — pointe de la clé.
 *
 * 1) Forme du bout (« bout », 6 valeurs), mesurée sur les profils haut / bas de la clé (une colonne par pixel de travail) :
 *    0. effilement      : largeur à 97 % de la longueur ÷ largeur de la lame ;
 *    1. largeur du bout : largeur sur les 1,5 % finaux ÷ largeur de la lame (≈ 0 pointue, ≈ 1 coupée droite) ;
 *    2. symétrie        : décalage du milieu du bout par rapport au milieu de la lame (÷ largeur de lame) ;
 *    3. longueur effilée: part de la longueur où la largeur est < 80 % de celle de la lame, en partant de la pointe ;
 *    4. netteté du bord : gradient du bord affiné à la pointe (÷ 255) ;
 *    5. correction      : déplacement de l'affinage (px de la photo ÷ longueur de la clé).
 * 2) Affinage en pleine résolution : bord du bout cherché le long de l'axe de la lame (maximum du gradient de gris,
 *    pas de 0,25 px) autour de l'extrémité du détourage, qui est à la taille de travail (≈ 1,7 px de la photo).
 */
import type { Point } from '../analysis.types';
import type { Gray } from './vision';

export const BOUT_FEATURES = ['effilement', 'largeur du bout', 'symétrie', 'longueur effilée', 'netteté du bord', 'correction'];

const r3 = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0);
const median = (v: number[]) => {
  const s = v.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

/** Forme du bout (4 premières valeurs) à partir des profils haut (hi) et bas (lo), de la tête (0) à la pointe (nb − 1). */
export function tipShape(hi: Float64Array, lo: Float64Array, nb: number): number[] {
  const width = (k: number) => (Number.isFinite(hi[k]) && Number.isFinite(lo[k]) ? hi[k] - lo[k] : NaN);
  const mid = (k: number) => (Number.isFinite(hi[k]) && Number.isFinite(lo[k]) ? (hi[k] + lo[k]) / 2 : NaN);
  const blade: number[] = [], bladeMid: number[] = [];
  for (let k = Math.floor(0.5 * nb); k < Math.floor(0.85 * nb); k++) {
    blade.push(width(k));
    bladeMid.push(mid(k));
  }
  const W = median(blade);
  if (!(W > 1)) return [0, 0, 0, 0];
  const end: number[] = [], endMid: number[] = [];
  for (let k = Math.max(0, Math.floor(0.985 * nb)); k < nb; k++) {
    end.push(width(k));
    endMid.push(mid(k));
  }
  let taper = 0;
  for (let k = nb - 1; k > 0.5 * nb; k--) {
    if (width(k) >= 0.8 * W) break;
    taper++;
  }
  return [r3(width(Math.min(nb - 1, Math.floor(0.97 * nb))) / W), r3(median(end) / W), r3((median(endMid) - median(bladeMid)) / W), r3(taper / nb)];
}

function sample(g: Gray, x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, w = g.width;
  const i = y0 * w + x0;
  return (g.data[i] * (1 - fx) + g.data[i + 1] * fx) * (1 - fy) + (g.data[i + w] * (1 - fx) + g.data[i + w + 1] * fx) * fy;
}

/**
 * Bord du bout affiné en pleine résolution le long de u (vers la pointe) : maximum du gradient de gris entre
 * −`inward` et +`outward` px. Rend le point affiné et la force du gradient (0 → 255).
 */
export function refineTip(gray: Gray, tip: Point, u: Point, outward: number, inward: number): { point: Point; gradient: number } {
  let best = 0, bestT = 0;
  for (let t = -inward; t <= outward; t += 0.25) {
    const x = tip[0] + t * u[0], y = tip[1] + t * u[1];
    if (x < 1 || y < 1 || x >= gray.width - 2 || y >= gray.height - 2) continue;
    const g = Math.abs(sample(gray, x + 0.5 * u[0], y + 0.5 * u[1]) - sample(gray, x - 0.5 * u[0], y - 0.5 * u[1]));
    if (g > best) {
      best = g;
      bestT = t;
    }
  }
  return { point: [tip[0] + bestT * u[0], tip[1] + bestT * u[1]], gradient: best };
}
