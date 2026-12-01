/**
 * Creux par MINIMUMS LOCAUX de la fonction profil, et choix des N bons creux quand l'utilisateur a saisi leur nombre.
 *
 * 1. Fonction profil f(x) : hauteur du bord des dents au-dessus du dos (profil dense, de la butée à la pointe), lissée.
 *    Zones exclues : les premiers % après la butée (épaulement) et le biseau de la pointe.
 * 2. Minimums locaux (f' passe de − à +), décrits par leur proéminence (descente sous le plus bas des deux sommets
 *    voisins), leur largeur à mi-proéminence et leur position. Deux minimums plus proches qu'une demi-largeur de creux
 *    sont le même creux à fond plat : le plus profond est gardé, placé au milieu du fond.
 * 3. N saisi < M trouvés : toutes les combinaisons de N parmi M sont notées (proéminences, régularité du pas, distance
 *    aux bords), les repères placés par l'utilisateur comptant d'office ; la meilleure l'emporte. N > M : le lissage
 *    est retiré pour faire apparaître les creux peu marqués.
 * 4. Fond de chaque creux affiné par une parabole sur le minimum et ses deux voisins (précision sous le pixel).
 */
import type { DenseLine, Point } from '../types';

export interface MinimumLocal {
  /** Indice dans le profil dense. */
  i: number;
  /** Position le long de X (px depuis la butée), fond affiné. */
  x: number;
  /** Hauteur du fond au-dessus du dos (px). */
  h: number;
  proeminence: number;
  largeur: number;
  /** Fond du creux (photo) et pied sur le dos, à l'aplomb. */
  fond: Point;
  pied: Point;
}

/** Poids du score d'une combinaison (calibrables) : régularité du pas et bords. */
export const POIDS_SELECTION = { regularite: 1, bord: 0.5 };

const lisser = (v: number[], r: number) =>
  r <= 0
    ? v.slice()
    : v.map((_, i) => {
        let s = 0, n = 0;
        for (let j = Math.max(0, i - r); j <= Math.min(v.length - 1, i + r); j++) (s += v[j]), n++;
        return s / n;
      });

const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Minimums locaux de la fonction profil (lissage en nombre de lignes de chaque côté). */
export function minimumsLocaux(lines: DenseLine[], lissage = 2): MinimumLocal[] {
  const n = lines.length;
  if (n < 7) return [];
  const f = lisser(lines.map((l) => l.heightPx), lissage);
  const hMax = Math.max(...f);
  // Zones exclues : épaulement (3 % après la butée) et biseau de la pointe (descente finale continue).
  const debut = Math.max(1, Math.round(0.03 * n));
  let fin = n - 2;
  while (fin > debut + 2 && f[fin] <= f[fin - 1] + 1e-9) fin--;
  fin = Math.min(n - 2, fin + 1);
  const out: MinimumLocal[] = [];
  for (let i = debut; i <= fin; i++) {
    if (!(f[i] <= f[i - 1] && f[i] < f[i + 1])) continue;
    // Proéminence : sommets à gauche et à droite jusqu'à un point plus bas que le minimum.
    let gauche = f[i], droite = f[i];
    for (let k = i - 1; k >= 0 && f[k] >= f[i]; k--) gauche = Math.max(gauche, f[k]);
    for (let k = i + 1; k < n && f[k] >= f[i]; k++) droite = Math.max(droite, f[k]);
    const prom = Math.min(gauche, droite) - f[i];
    if (!(prom > 0.01 * hMax)) continue;
    // Largeur à mi-proéminence.
    const seuil = f[i] + prom / 2;
    let a = i, b = i;
    while (a > 0 && f[a - 1] < seuil) a--;
    while (b < n - 1 && f[b + 1] < seuil) b++;
    // Fond affiné : sommet de la parabole passant par (i − 1, i, i + 1), borné à ± 0,5 ligne.
    const d = f[i - 1] - 2 * f[i] + f[i + 1];
    const t = d > 1e-9 ? Math.max(-0.5, Math.min(0.5, (f[i - 1] - f[i + 1]) / (2 * d))) : 0;
    const j = t >= 0 ? i : i - 1, u = t >= 0 ? t : 1 + t;
    const l0 = lines[j], l1 = lines[Math.min(n - 1, j + 1)];
    out.push({
      i,
      x: l0.x + (l1.x - l0.x) * u,
      h: f[i] - (d > 1e-9 ? (d * t * t) / 2 : 0),
      proeminence: prom,
      largeur: Math.max(1, lines[b].x - lines[a].x),
      fond: lerp(l0.top, l1.top, u),
      pied: lerp(l0.base, l1.base, u),
    });
  }
  // Fonds plats : minimums plus proches qu'une demi-largeur de creux fusionnés (le plus profond, au milieu du fond).
  const fusion: MinimumLocal[] = [];
  for (const m of out) {
    const p = fusion[fusion.length - 1];
    if (p && m.x - p.x < 0.5 * Math.max(p.largeur, m.largeur)) {
      const garde = m.h < p.h ? m : p;
      fusion[fusion.length - 1] = { ...garde, x: (p.x + m.x) / 2, fond: lerp(p.fond, m.fond, 0.5), pied: lerp(p.pied, m.pied, 0.5), proeminence: Math.max(p.proeminence, m.proeminence) };
    } else fusion.push(m);
  }
  return fusion;
}

/** Combinaisons de k éléments parmi n (indices), en ordre. */
function* combinaisons(n: number, k: number): Generator<number[]> {
  const c = Array.from({ length: k }, (_, i) => i);
  if (k === 0) {
    yield [];
    return;
  }
  while (true) {
    yield c.slice();
    let i = k - 1;
    while (i >= 0 && c[i] === n - k + i) i--;
    if (i < 0) return;
    c[i]++;
    for (let j = i + 1; j < k; j++) c[j] = c[j - 1] + 1;
  }
}

const nCk = (n: number, k: number) => {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
};

/**
 * Choisit `n` creux parmi les minimums : `imposes` = positions X (px) des repères placés par l'utilisateur, comptés
 * d'office ; `L` = longueur butée → pointe (px). Rend les minimums choisis en plus des imposés, triés le long de X.
 */
export function choisirCreux(mins: MinimumLocal[], n: number, L: number, imposes: number[] = []): MinimumLocal[] {
  const reste = Math.max(0, n - imposes.length);
  if (reste === 0) return [];
  const tol = Math.max(4, 0.015 * L);
  const libres = mins.filter((m) => !imposes.some((x) => Math.abs(x - m.x) < tol));
  if (libres.length <= reste) return libres;
  const promMax = Math.max(...libres.map((m) => m.proeminence)) || 1;
  const score = (choix: MinimumLocal[]) => {
    const xs = [...choix.map((m) => m.x), ...imposes].sort((a, b) => a - b);
    const pas = xs.slice(1).map((x, i) => x - xs[i]);
    const moy = pas.length ? pas.reduce((a, b) => a + b, 0) / pas.length : 0;
    const cv = pas.length >= 2 && moy > 0 ? Math.sqrt(pas.reduce((s, p) => s + (p - moy) ** 2, 0) / pas.length) / moy : 0;
    const bord = choix.reduce((s, m) => s + Math.max(0, 1 - Math.min(m.x, L - m.x) / (0.06 * L)), 0);
    return choix.reduce((s, m) => s + m.proeminence / promMax, 0) - POIDS_SELECTION.regularite * cv - POIDS_SELECTION.bord * bord;
  };
  // Recherche exhaustive tant qu'elle reste rapide ; sinon les plus proéminents.
  if (nCk(libres.length, reste) > 20000) return [...libres].sort((a, b) => b.proeminence - a.proeminence).slice(0, reste).sort((a, b) => a.x - b.x);
  let best: MinimumLocal[] = [], bestS = -Infinity;
  for (const c of combinaisons(libres.length, reste)) {
    const choix = c.map((k) => libres[k]);
    const s = score(choix);
    if (s > bestS) (bestS = s), (best = choix);
  }
  return best;
}

/** Minimums puis choix des N creux ; sans lissage si le profil lissé en donne trop peu. */
export function creuxParMinimums(lines: DenseLine[], n: number, imposes: number[] = []): MinimumLocal[] {
  const L = lines.length ? lines[lines.length - 1].x - lines[0].x : 0;
  let mins = minimumsLocaux(lines, 2);
  if (mins.length < n - imposes.length) mins = minimumsLocaux(lines, 0);
  return choisirCreux(mins, n, L, imposes);
}
