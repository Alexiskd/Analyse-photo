/**
 * Contraintes entre les creux d'une même clé :
 *
 * 1. Une seule fraise (ajustement global) : tous les creux sont taillés par la même fraise, donc ont la même forme
 *    (V, V à fond plat, V à fond arrondi, U), la même pente de flanc et la même largeur de fond. Le moteur géométrique
 *    essaie, par force brute, chaque combinaison commune (forme, pente, largeur) ; pour chacune, chaque creux ne garde
 *    que son centre et son fond propres (meilleurs dans sa fenêtre). La combinaison retenue est celle dont l'erreur
 *    totale sur tous les creux est la plus faible : un creux abîmé (reflet, ombre) est tenu par les autres.
 *
 * 2. Grille des positions : les centres sont régulièrement espacés, xᵢ = x₀ + kᵢ · pas. Le pas est estimé sur les
 *    écarts entre centres voisins (un écart double = un creux manqué entre les deux), puis x₀ et le pas sont ajustés par
 *    moindres carrés. Un centre loin de la grille (plus de 25 % du pas) est marqué « hors grille » ; une position de
 *    grille sans creux entre le premier et le dernier est signalée comme creux manqué possible.
 */
import { FormeV, formeCreux } from './moteur-v';

export interface CreuxGlobal {
  x: number;
  fond: number;
  erreur: number;
}

export interface AjustementGlobal {
  forme: FormeV;
  pente: number;
  largeurFond: number;
  /** Erreur quadratique moyenne sur tous les creux (px) et ressemblance 0 → 1. */
  erreur: number;
  ressemblance: number;
  creux: CreuxGlobal[];
  essais: number;
}

export interface GrilleCreux {
  x0: number;
  pas: number;
  /** Rang de chaque creux sur la grille, sa position sur la grille, l'écart mesuré − grille (px). */
  rangs: number[];
  positions: number[];
  residus: number[];
  horsGrille: boolean[];
  /** Positions de la grille sans creux trouvé (entre le premier et le dernier creux). */
  manquants: number[];
  /** Écart moyen absolu à la grille (px). */
  residuMoyen: number;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Meilleur centre et fond d'un creux pour une forme donnée, dans la fenêtre [i0, i1]. */
function meilleurCreux(xs: number[], h: number[], i0: number, i1: number, haut: number, forme: FormeV, p: number, w: number) {
  const px = xs.slice(i0, i1 + 1), ph = h.slice(i0, i1 + 1);
  const hMin = Math.min(...ph), prof = haut - hMin;
  const dans = ph.map((v) => v < haut - 0.05 * prof);
  const span = px[px.length - 1] - px[0];
  const pas = Math.max(0.25, span / 160);
  let best = { x: px[0], fond: hMin, e2: Infinity };
  const essai = (c: number) => {
    let s = 0, k = 0;
    for (let i = 0; i < px.length; i++) if (dans[i]) (s += ph[i] - formeCreux(forme, Math.abs(px[i] - c), p, w)), k++;
    const f = k ? s / k : hMin;
    let e2 = 0;
    for (let i = 0; i < px.length; i++) e2 += (Math.min(haut, f + formeCreux(forme, Math.abs(px[i] - c), p, w)) - ph[i]) ** 2;
    if (e2 < best.e2) best = { x: c, fond: f, e2 };
  };
  for (let c = px[0] + 0.15 * span; c <= px[0] + 0.85 * span; c += pas) essai(c);
  const c0 = best.x;
  for (let dc = -pas; dc <= pas + 1e-9; dc += pas / 5) essai(c0 + dc);
  return { ...best, n: px.length };
}

/**
 * Ajustement global d'une fraise commune sur les fenêtres de creux (indices dans xs). null s'il y a moins de 2 creux.
 */
export function ajustementGlobal(xs: number[], h: number[], fenetres: Array<[number, number]>, haut: number): AjustementGlobal | null {
  const f = fenetres.map(([a, b]) => [Math.max(0, a), Math.min(xs.length - 1, b)] as [number, number]).filter(([a, b]) => b - a >= 4);
  if (f.length < 2 || f.length !== fenetres.length) return null;
  const spans = f.map(([a, b]) => xs[b] - xs[a]);
  const spanMed = [...spans].sort((p, q) => p - q)[spans.length >> 1];
  const pentes = Array.from({ length: 13 }, (_, i) => 0.25 * Math.pow(16, i / 12));
  const largeurs = [0.05, 0.12, 0.2, 0.3, 0.45].map((v) => v * spanMed);
  const formes: Array<[FormeV, number[]]> = [['V', [0]], ['V-plat', largeurs], ['V-arrondi', largeurs], ['U', largeurs]];
  let best: { forme: FormeV; p: number; w: number; e2: number; n: number; creux: Array<{ x: number; fond: number; e2: number; n: number }> } | null = null;
  let essais = 0;
  for (const [forme, ws] of formes)
    for (const w of ws)
      for (const p of pentes) {
        const cs = f.map(([a, b]) => meilleurCreux(xs, h, a, b, haut, forme, p, w));
        essais += cs.length;
        const e2 = cs.reduce((s, c) => s + c.e2, 0), n = cs.reduce((s, c) => s + c.n, 0);
        if (!best || e2 / n < best.e2 / best.n) best = { forme, p, w, e2, n, creux: cs };
      }
  if (!best) return null;
  const profMed = [...best.creux.map((c) => haut - c.fond)].sort((p, q) => p - q)[best.creux.length >> 1];
  const erreur = Math.sqrt(best.e2 / best.n);
  return {
    forme: best.forme,
    pente: r3(best.p),
    largeurFond: r3(best.w),
    erreur: r3(erreur),
    ressemblance: r3(Math.max(0, Math.min(1, 1 - erreur / (0.15 * Math.max(1e-6, profMed))))),
    creux: best.creux.map((c) => ({ x: r3(c.x), fond: r3(c.fond), erreur: r3(Math.sqrt(c.e2 / c.n)) })),
    essais,
  };
}

/** Grille régulière des centres (triés le long de X). null s'il y a moins de 3 creux. */
export function grilleCreux(centres: number[]): GrilleCreux | null {
  if (centres.length < 3) return null;
  const xs = [...centres];
  const ecarts = xs.slice(1).map((x, i) => x - xs[i]).filter((d) => d > 0);
  if (ecarts.length < 2) return null;
  // Pas : le plus petit groupe d'écarts cohérents (médiane du tiers inférieur), puis rangs entiers.
  const tri = [...ecarts].sort((p, q) => p - q);
  let pas = tri[Math.floor((tri.length - 1) / 3)];
  if (!(pas > 0)) return null;
  let rangs = xs.map((x) => Math.round((x - xs[0]) / pas));
  // Moindres carrés x = x0 + k·pas, deux passes (la seconde sans les centres hors grille).
  let x0 = xs[0];
  for (let passe = 0; passe < 2; passe++) {
    const garde = xs.map((x, i) => passe === 0 || Math.abs(x - (x0 + rangs[i] * pas)) <= 0.25 * pas);
    const ks = rangs.filter((_, i) => garde[i]), vs = xs.filter((_, i) => garde[i]);
    if (ks.length < 2) break;
    const mk = ks.reduce((s, k) => s + k, 0) / ks.length, mv = vs.reduce((s, v) => s + v, 0) / vs.length;
    let skv = 0, skk = 0;
    for (let i = 0; i < ks.length; i++) (skv += (ks[i] - mk) * (vs[i] - mv)), (skk += (ks[i] - mk) ** 2);
    if (skk > 0) {
      pas = skv / skk;
      x0 = mv - pas * mk;
    }
    rangs = xs.map((x) => Math.round((x - x0) / pas));
  }
  const positions = rangs.map((k) => x0 + k * pas);
  const residus = xs.map((x, i) => x - positions[i]);
  const horsGrille = residus.map((r) => Math.abs(r) > 0.25 * pas);
  const pris = new Set(rangs);
  const manquants: number[] = [];
  for (let k = Math.min(...rangs); k <= Math.max(...rangs); k++) if (!pris.has(k)) manquants.push(r3(x0 + k * pas));
  const dans = residus.filter((_, i) => !horsGrille[i]);
  return {
    x0: r3(x0),
    pas: r3(pas),
    rangs,
    positions: positions.map(r3),
    residus: residus.map(r3),
    horsGrille,
    manquants,
    residuMoyen: r3(dans.length ? dans.reduce((s, r) => s + Math.abs(r), 0) / dans.length : 0),
  };
}
