/**
 * Gomme de fond locale v2, sans IA embarquée ni API : segmentation énergétique type GrabCut.
 *
 * 1. Modèle de fond LOCAL par tuiles (inchangé v1) : couleur de fond attendue en tout point, qui suit
 *    les gradients d'éclairage, le vignettage et les reflets du support.
 * 2. GRAINES : les pixels proches du fond attendu (tuile de fond, écart faible) sont des graines FOND ;
 *    les pixels nettement différents (teinte, luminosité, texture) sont des graines OBJET ; le reste est inconnu.
 * 3. GRABCUT : deux modèles couleur GMM (5 composantes, 4 caractéristiques : R, V, B et écart de
 *    luminance au fond local, qui sépare le métal de l'ombre portée) appris sur les graines, raffinés
 *    par la segmentation ; coûts de données −log N(x), coût de frontière modéré sur les bords de Canny
 *    et fort ailleurs ; l'énergie est minimisée par COUPE MINIMALE Boykov-Kolmogorov (optimale, sans
 *    seuil). Deux passes : la première coupe raffine les GMM, la seconde produit le masque.
 * 4. Nettoyage : plus grande composante (la clé), trous bouchés, ouverture puis fermeture.
 *
 * La coupe est résolue à mi-taille de travail (≤ 600 px de côté, rapide) ; le masque est ensuite
 * agrandi à la taille de travail et le contour affiné en pleine résolution par refineMaskEdges
 * (surface-filter.ts), appelé juste après par background-removal.ts.
 */
import type { Gray } from '../mesure/vision';
import { canny, medianBlur5, resizeArea, sobel } from '../mesure/vision';

export interface EraserResult {
  /** Masque objet (0/1) à la taille de travail. */
  mask: Uint8Array;
  gray: Gray;
  edges: Uint8Array;
  /** Couleur de fond attendue au centre de la photo. */
  background: [number, number, number];
  /** Couleur de fond attendue en (x, y) (modèle local), pour le moteur de texture. */
  bgAt: (x: number, y: number) => [number, number, number];
}

export interface EraserOptions {
  /** Écart de chromaticité (somme |Δr|+|Δg|+|Δb|) au-delà duquel un pixel devient graine d'objet. */
  chroma?: number;
  /** Rapport de luminosité au-delà duquel un pixel plus clair que le fond devient graine d'objet. */
  brighter?: number;
  /** Écart-type local (gris) au-delà duquel un pixel sombre texturé devient graine d'objet. */
  texture?: number;
}

/* ────────────────────────────── Coupe minimale (Boykov-Kolmogorov) ────────────────────────── */

/**
 * Coupe minimale d'une énergie binaire sur grille 4-connexe : coûts de données (arêtes vers source
 * et puits) et coûts de frontière symétriques. Optimal (maxflow), aucun réglage de seuil.
 */
class GridCut {
  private readonly w: number;
  private readonly n: number;
  private readonly sCap: Float64Array;
  private readonly tCap: Float64Array;
  /** Résiduelles des n-liens : une paire (e, e^1) par lien, horizontal puis vertical. */
  private readonly resid: Float64Array;
  private readonly adjOff: Int32Array;
  private readonly adjTo: Int32Array;
  private readonly adjEdge: Int32Array;
  private readonly tree: Int8Array;
  private readonly parentEdge: Int32Array;
  private readonly parentNode: Int32Array;
  /** Cible de chaque arête e (vers laquelle elle pointe). */
  private readonly edgeTo: Int32Array;
  private readonly active: Int32Array;
  private nActive = 0;
  private readonly inActive: Uint8Array;
  private orphans: Int32Array;
  private nOrphan = 0;
  private readonly inOrphan: Uint8Array;

  constructor(w: number, h: number, cap: Float64Array) {
    const n = w * h;
    this.w = w;
    this.n = n;
    this.sCap = new Float64Array(n);
    this.tCap = new Float64Array(n);
    const pairsH = h * Math.max(0, w - 1);
    this.resid = new Float64Array(cap.length);
    this.resid.set(cap);
    // CSR du voisinage 4-connexe.
    this.adjOff = new Int32Array(n + 1);
    const deg = new Int32Array(n);
    const pos = new Int32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      deg[p] = (x > 0 ? 1 : 0) + (x < w - 1 ? 1 : 0) + (y > 0 ? 1 : 0) + (y < h - 1 ? 1 : 0);
    }
    let acc = 0;
    for (let i = 0; i < n; i++) { this.adjOff[i] = acc; acc += deg[i]; pos[i] = acc; }
    this.adjOff[n] = acc;
    this.adjTo = new Int32Array(acc);
    this.adjEdge = new Int32Array(acc);
    // Cible de chaque arête (2 par paire), et CSR : lien horizontal k = y*(w-1)+x, vertical après.
    const nPairs = pairsH + (h - 1) * w;
    this.edgeTo = new Int32Array(2 * nPairs);
    const setPair = (e: number, p: number, q: number) => { this.edgeTo[e] = q; this.edgeTo[e ^ 1] = p; };
    for (let y = 0; y < h; y++) for (let x = 0; x < w - 1; x++) setPair(2 * (y * (w - 1) + x), y * w + x, y * w + x + 1);
    for (let y = 0; y < h - 1; y++) for (let x = 0; x < w; x++) setPair(2 * (pairsH + y * w + x), y * w + x, y * w + x + w);
    const add = (p: number, e: number) => { pos[p]--; this.adjTo[pos[p]] = this.edgeTo[e]; this.adjEdge[pos[p]] = e; };
    // pos[] décroît du vers adjOff[p] : ordre d'insertion indifférent.
    for (let e = 0; e < this.edgeTo.length; e += 2) {
      const p = this.edgeTo[e];
      add(p, e);
      add(this.edgeTo[e ^ 1], e ^ 1);
    }
    this.tree = new Int8Array(n);
    this.parentEdge = new Int32Array(n).fill(-1);
    this.parentNode = new Int32Array(n).fill(-1);
    this.active = new Int32Array(n);
    this.inActive = new Uint8Array(n);
    this.orphans = new Int32Array(2 * n + 8);
    this.nOrphan = 0;
    this.inOrphan = new Uint8Array(n);
  }

  setData(i: number, dBg: number, dFg: number): void {
    this.sCap[i] = dBg;
    this.tCap[i] = dFg;
  }

  /** Graine objet : forcé côté source. p côté source paie tCap = D(objet) ; p côté puits paierait
   *  sCap = D(fond), rendu infini : la coupe ne peut donc jamais le mettre du côté fond. */
  seedFg(i: number): void { this.sCap[i] = Infinity; }
  /** Graine fond : forcé côté puits (tCap infini : le placer côté objet coûterait trop cher). */
  seedBg(i: number): void { this.tCap[i] = Infinity; }

  private pushActive(p: number): void {
    if (this.inActive[p]) return;
    this.inActive[p] = 1;
    this.active[this.nActive++] = p;
  }

  private pushOrphan(p: number): void {
    if (this.inOrphan[p]) return;
    this.inOrphan[p] = 1;
    if (this.nOrphan >= this.orphans.length) {
      const bigger = new Int32Array(this.orphans.length * 2);
      bigger.set(this.orphans);
      this.orphans = bigger;
    }
    this.orphans[this.nOrphan++] = p;
  }

  /** Maxflow ; arbre source = objet, arbre puits = fond. */
  run(): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      this.parentEdge[i] = -1;
      this.parentNode[i] = -1;
      if (this.sCap[i] > 0) { this.tree[i] = 1; this.pushActive(i); }
      else if (this.tCap[i] > 0) { this.tree[i] = 2; this.pushActive(i); }
      else this.tree[i] = 0;
    }
    for (;;) {
      /* 1) Croissance : étend les arbres en résiduelle positive jusqu'à ce qu'ils se touchent. */
      let a = -1; // dernier nœud côté source du chemin trouvé
      let e = -1; // arête a→b qui relie les deux arbres
      while (this.nActive > 0) {
        const p = this.active[this.nActive - 1];
        const tp = this.tree[p];
        if (tp === 0) { this.nActive--; this.inActive[p] = 0; continue; }
        let attached = 0;
        for (let k = this.adjOff[p]; k < this.adjOff[p + 1]; k++) {
          const ed = this.adjEdge[k];
          if (this.resid[ed] <= 0) continue;
          const q = this.adjTo[k];
          if (this.tree[q] === 0) {
            this.tree[q] = tp;
            this.parentNode[q] = p;
            this.parentEdge[q] = tp === 1 ? ed : ed ^ 1;
            this.pushActive(q);
            attached++;
          } else if (tp === 1 && this.tree[q] === 2) {
            a = p;
            e = ed;
            break;
          }
        }
        if (e >= 0) break;
        if (!attached) { this.nActive--; this.inActive[p] = 0; }
      }
      if (e < 0) break; // arbres bloqués : coupe minimale atteinte.
      const b = this.edgeTo[e];
      /* 2) Augmentation : goulot sur source→a, a→b, b→puis. */
      const chainCap = (p: number) => { let m = Infinity; for (let c = p; this.parentEdge[c] >= 0; c = this.parentNode[c]) m = Math.min(m, this.resid[this.parentEdge[c]]); return m; };
      let f = Math.min(this.sCap[a], this.tCap[b], this.resid[e], chainCap(a), chainCap(b));
      if (!Number.isFinite(f) || f <= 0) f = Math.min(this.resid[e], chainCap(a), chainCap(b), Math.min(this.sCap[a], this.tCap[b]));
      this.sCap[a] -= f;
      this.tCap[b] -= f;
      this.resid[e] -= f;
      this.resid[e ^ 1] += f;
      for (let c = a; this.parentEdge[c] >= 0; c = this.parentNode[c]) {
        const pe = this.parentEdge[c];
        this.resid[pe] -= f;
        this.resid[pe ^ 1] += f;
        if (this.resid[pe] <= 0) { this.parentEdge[c] = -1; this.parentNode[c] = -1; this.pushOrphan(c); }
      }
      for (let c = b; this.parentEdge[c] >= 0; c = this.parentNode[c]) {
        const pe = this.parentEdge[c];
        this.resid[pe] -= f;
        this.resid[pe ^ 1] += f;
        if (this.resid[pe] <= 0) { this.parentEdge[c] = -1; this.parentNode[c] = -1; this.pushOrphan(c); }
      }
      if (this.sCap[a] <= 0) { this.parentEdge[a] = -1; this.parentNode[a] = -1; this.pushOrphan(a); }
      if (this.tCap[b] <= 0) { this.parentEdge[b] = -1; this.parentNode[b] = -1; this.pushOrphan(b); }
      /* 3) Adoption : rattache les orphelins à leur arbre, sinon les libère. */
      while (this.nOrphan > 0) {
        const p = this.orphans[--this.nOrphan];
        this.inOrphan[p] = 0;
        const tp = this.tree[p];
        if (tp === 0) continue;
        // Parent valide : même arbre, arête en résiduelle positive DANS LE SENS DE L'AUGMENTATION
        // (z→p pour l'arbre source, p→z pour l'arbre puits), z lui-même rattaché (ou racine vivante).
        let found = false;
        for (let k = this.adjOff[p]; k < this.adjOff[p + 1]; k++) {
          const ez = this.adjEdge[k]; // p→z
          const z = this.adjTo[k];
          if (this.tree[z] !== tp) continue;
          const residOk = tp === 1 ? this.resid[ez ^ 1] > 0 : this.resid[ez] > 0;
          if (!residOk) continue;
          const zRooted = this.parentEdge[z] >= 0 || (tp === 1 ? this.sCap[z] > 0 : this.tCap[z] > 0);
          if (!zRooted) continue;
          this.parentEdge[p] = tp === 1 ? ez ^ 1 : ez;
          this.parentNode[p] = z;
          found = true;
          break;
        }
        if (found) { this.pushActive(p); continue; }
        this.tree[p] = 0;
        this.parentEdge[p] = -1;
        this.parentNode[p] = -1;
        this.inActive[p] = 0;
        for (let k = this.adjOff[p]; k < this.adjOff[p + 1]; k++) {
          const z = this.adjTo[k];
          if (this.tree[z] === tp && this.parentNode[z] === p) { this.parentEdge[z] = -1; this.parentNode[z] = -1; this.pushOrphan(z); }
        }
      }
    }
  }

  /** Côté source (objet) : arbre source, ou cheminement résiduel depuis la source. */
  labels(): Uint8Array {
    const out = new Uint8Array(this.n);
    for (let i = 0; i < this.n; i++) out[i] = this.sCap[i] > 0 || this.tree[i] === 1 ? 1 : 0;
    return out;
  }
}

/* ────────────────────────────────────── Utilitaires ─────────────────────────────────────── */

/** Médiane. */
const med = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0);

/** Morphologie carrée (rayon r), séparable : dilatation (max) ou érosion (min). */
export function morph(src: Uint8Array, w: number, h: number, r: number, dilate: boolean): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const win = 2 * r + 1;
  const oob = dilate ? 0 : 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let cnt = 0;
    for (let k = -r; k <= r; k++) cnt += k < 0 || k >= w ? oob : src[row + k] ? 1 : 0;
    for (let x = 0; x < w; x++) {
      tmp[row + x] = dilate ? (cnt > 0 ? 1 : 0) : cnt === win ? 1 : 0;
      const o = x - r, i = x + r + 1;
      cnt -= o < 0 ? oob : src[row + o] ? 1 : 0;
      cnt += i >= w ? oob : src[row + i] ? 1 : 0;
    }
  }
  const cnt = new Int32Array(w);
  for (let k = -r; k <= r; k++) {
    if (k < 0 || k >= h) { if (oob) for (let x = 0; x < w; x++) cnt[x]++; }
    else { const row = k * w; for (let x = 0; x < w; x++) cnt[x] += tmp[row + x]; }
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) out[row + x] = dilate ? (cnt[x] > 0 ? 1 : 0) : cnt[x] === win ? 1 : 0;
    const o = y - r, i = y + r + 1;
    if (o < 0) { if (oob) for (let x = 0; x < w; x++) cnt[x]--; }
    else { const ro = o * w; for (let x = 0; x < w; x++) cnt[x] -= tmp[ro + x]; }
    if (i >= h) { if (oob) for (let x = 0; x < w; x++) cnt[x]++; }
    else { const ri = i * w; for (let x = 0; x < w; x++) cnt[x] += tmp[ri + x]; }
  }
  return out;
}

/** Bouchage des trous internes (zones de fond qui ne touchent pas le bord de l'image). */
function fillHoles(mask: Uint8Array, w: number, h: number): void {
  const n = w * h;
  const outside = new Uint8Array(n);
  const q: number[] = [];
  const seed = (i: number) => { if (!mask[i] && !outside[i]) { outside[i] = 1; q.push(i); } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  for (let k = 0; k < q.length; k++) {
    const i = q[k], x = i % w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < n - w) seed(i + w);
  }
  for (let i = 0; i < n; i++) if (!mask[i] && !outside[i]) mask[i] = 1;
}

/** Plus grande composante 4-connexe du masque ; les autres (poussières, objets) sont retirées. */
function keepLargest(mask: Uint8Array, w: number, h: number): void {
  const n = w * h;
  const labels = new Int32Array(n);
  const stack: number[] = [];
  let best = 0;
  let bestLabel = 0;
  let next = 0;
  for (let s = 0; s < n; s++) {
    if (!mask[s] || labels[s]) continue;
    next++;
    let area = 0;
    labels[s] = next;
    stack.push(s);
    while (stack.length) {
      const p = stack.pop()!;
      area++;
      const x = p % w;
      for (const j of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p >= w ? p - w : -1, p < n - w ? p + w : -1]) {
        if (j >= 0 && mask[j] && !labels[j]) { labels[j] = next; stack.push(j); }
      }
    }
    if (area > best) { best = area; bestLabel = next; }
  }
  for (let i = 0; i < n; i++) mask[i] = labels[i] === bestLabel ? 1 : 0;
}

/* ───────────────────────────── Modèle de fond local (v1, conservé) ───────────────────────── */

/**
 * Modèle de fond LOCAL : couleur médiane par tuile, tuiles « fond » = même teinte que le fond global et
 * luminosité proche de celle de leurs voisines ; les autres tuiles (clé, objets) prennent la couleur
 * des tuiles de fond voisines. Interpolation bilinéaire entre centres de tuiles. Suit les reflets et
 * dégradés forts (fond brillant, similicuir) qu'une surface quadratique ne suit pas.
 */
export function localBackgroundModel(R: Uint8Array, G: Uint8Array, B: Uint8Array, w: number, h: number) {
  const tile = Math.max(8, Math.round(Math.min(w, h) / 24));
  const gw = Math.max(1, Math.floor(w / tile)), gh = Math.max(1, Math.floor(h / tile));
  const C: Array<[number, number, number]> = [];
  for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
    const r: number[] = [], g: number[] = [], b: number[] = [];
    for (let y = ty * tile; y < Ty(ty, tile, h); y += 2) for (let x = tx * tile; x < Ty(tx, tile, w); x += 2) {
      const i = y * w + x;
      r.push(R[i]); g.push(G[i]); b.push(B[i]);
    }
    C.push([med(r), med(g), med(b)]);
  }
  const lum = (c: number[]) => c[0] + c[1] + c[2] + 1;
  const chroma = (c: number[]) => [c[0] / lum(c), c[1] / lum(c), c[2] / lum(c)];
  const ch = C.map(chroma);
  const gc = [0, 1, 2].map((k) => med(ch.map((c) => c[k])));
  const cand = ch.map((c, k) => Math.abs(c[0] - gc[0]) + Math.abs(c[1] - gc[1]) + Math.abs(c[2] - gc[2]) < (Math.max(...C[k]) >= 170 ? 0.08 : 0.04));
  const gl = med(C.map(lum));
  let isBg = cand.map((c, k) => c && Math.abs(lum(C[k]) / gl - 1) < 0.2);
  for (let it = 0; it < gw + gh; it++) {
    let changed = false;
    const next = isBg.slice();
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      const k = ty * gw + tx;
      if (isBg[k] || !cand[k]) continue;
      for (let dy = -1; dy <= 1 && !next[k]; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = ty + dy, xx = tx + dx;
        if ((!dx && !dy) || yy < 0 || xx < 0 || yy >= gh || xx >= gw) continue;
        const j = yy * gw + xx;
        if (isBg[j] && Math.abs(lum(C[k]) / lum(C[j]) - 1) < 0.12) { next[k] = true; changed = true; break; }
      }
    }
    isBg = next;
    if (!changed) break;
  }
  if (!isBg.some(Boolean)) isBg = cand.some(Boolean) ? cand : C.map(() => true);
  const V: Array<[number, number, number]> = C.map((c, k) => {
    if (isBg[k]) return c;
    const tx = k % gw, ty = (k - tx) / gw;
    for (let rad = 1; rad <= Math.max(gw, gh); rad++) {
      const r: number[] = [], g: number[] = [], b: number[] = [];
      for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
        const yy = ty + dy, xx = tx + dx;
        if (yy < 0 || xx < 0 || yy >= gh || xx >= gw || !isBg[yy * gw + xx]) continue;
        const c2 = C[yy * gw + xx];
        r.push(c2[0]); g.push(c2[1]); b.push(c2[2]);
      }
      if (r.length >= 3 || (r.length && rad > 3)) return [med(r), med(g), med(b)];
    }
    return c;
  });
  const model = (x: number, y: number): [number, number, number] => {
    const fx = Math.min(gw - 1, Math.max(0, x / tile - 0.5)), fy = Math.min(gh - 1, Math.max(0, y / tile - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1);
    const ax = fx - x0, ay = fy - y0;
    const a = V[y0 * gw + x0], b = V[y0 * gw + x1], c = V[y1 * gw + x0], d = V[y1 * gw + x1];
    return [0, 1, 2].map((k) => (a[k] * (1 - ax) + b[k] * ax) * (1 - ay) + (c[k] * (1 - ax) + d[k] * ax) * ay) as [number, number, number];
  };
  // Affinage (hérité v1) : la médiane d'une tuile en partie couverte par la clé, son ombre ou un objet
  // est tirée vers l'intrus. On la recalcule sur les seuls pixels proches du modèle (±15 % de
  // luminance), deux fois : les tuiles contaminées reviennent à la couleur du fond qui les entoure.
  for (let pass = 0; pass < 4; pass++) {
    const starved = new Uint8Array(gw * gh);
    const nextV = V.map((v) => v.slice() as [number, number, number]);
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      // Tuile non-fond : sa valeur vient des tuiles voisines ; la recalculer sur ses propres
      // pixels y réintroduirait la clé (souvent de luminance proche du fond) et recontaminerait
      // l'interpolation autour de l'objet. On ne raffine que les tuiles de fond.
      if (!isBg[ty * gw + tx]) continue;
      const r: number[] = [], g: number[] = [], b: number[] = [];
      let total = 0;
      for (let y = ty * tile; y < Ty(ty, tile, h); y += 2)
        for (let x = tx * tile; x < Ty(tx, tile, w); x += 2) {
          total++;
          const i = y * w + x;
          const e = model(x, y);
          if (Math.abs((R[i] + G[i] + B[i] + 1) / (e[0] + e[1] + e[2] + 1) - 1) > 0.15) continue;
          r.push(R[i]); g.push(G[i]); b.push(B[i]);
        }
      if (r.length >= total * 0.25) nextV[ty * gw + tx] = [med(r), med(g), med(b)];
      else starved[ty * gw + tx] = 1;
    }
    for (let k = 0; k < V.length; k++) V[k] = nextV[k];
    // Tuile affamée (ombre portée, objet : presque aucun pixel proche du modèle) : sa médiane
    // d'origine est celle de l'intrus. Elle hérite de la couleur de ses voisines, par vagues,
    // pour ne pas laisser un fond "trop sombre" qui ferait passer le vrai fond pour plus clair.
    for (let wave = 0; wave < 3; wave++) {
      let filled = false;
      for (let k = 0; k < V.length; k++) {
        if (!starved[k]) continue;
        const tx = k % gw, ty = (k - tx) / gw;
        const r: number[] = [], g: number[] = [], b: number[] = [];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const yy = ty + dy, xx = tx + dx;
          if ((dx || dy) && yy >= 0 && xx >= 0 && yy < gh && xx < gw && !starved[yy * gw + xx]) {
            const c = V[yy * gw + xx]; r.push(c[0]); g.push(c[1]); b.push(c[2]);
          }
        }
        if (r.length >= 3) { V[k] = [med(r), med(g), med(b)]; starved[k] = 0; filled = true; }
      }
      if (!filled) break;
    }
  }
  const bgTile = (x: number, y: number) => isBg[Math.min(gh - 1, Math.floor(y / tile)) * gw + Math.min(gw - 1, Math.floor(x / tile))];
  return { model, bgTile, tile, gw, gh, isBg };
}
/** Borne de la boucle de tuile (min du bord suivant de tuile et de l'image). */
function Ty(t: number, tile: number, size: number): number {
  return Math.min((t + 1) * tile, size);
}

/* ─────────────────────────────────────── GMM couleur ────────────────────────────────────── */

/** Mélange gaussien diagonal à K composantes, appris par k-means (init ++ échantillonnée) + variances. */
class Gmm {
  private readonly k: number;
  private readonly dim: number;
  private mu: Float64Array;
  private sd: Float64Array;
  private cnt: number;

  private readonly floors: number[];
  constructor(floors: number[], kMixture = 5) {
    this.k = kMixture;
    this.floors = floors;
    this.dim = floors.length;
    this.mu = new Float64Array(this.k * this.dim);
    this.sd = new Float64Array(this.k * this.dim);
    this.cnt = 0;
    for (let c = 0; c < this.k; c++) for (let d = 0; d < this.dim; d++) this.sd[c * this.dim + d] = floors[d];
  }

  learn(pts: Float64Array, n: number): void {
    const { k, dim } = this;
    if (!n) return;
    this.cnt = n;
    const stride = Math.max(1, Math.floor(n / 20000));
    const sample: number[] = [];
    for (let i = 0; i < n; i += stride) sample.push(i);
    const m = Math.max(k, sample.length);
    let seed = 987654321;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    // k-means++ : premier centre au hasard, chaque suivant proportionnellement à sa distance²
    // au plus proche des centres déjà choisis.
    const dist2 = (i: number, c: number) => { let s = 0; for (let d = 0; d < dim; d++) s += (pts[sample[i] * dim + d] - this.mu[c * dim + d]) ** 2; return s; };
    const d2 = new Float64Array(m).fill(Infinity);
    const first = Math.floor(rnd() * m);
    for (let d = 0; d < dim; d++) this.mu[d] = pts[sample[first] * dim + d];
    for (let c = 1; c < k; c++) {
      let total = 0;
      for (let i = 0; i < m; i++) { let bd = Infinity; for (let o = 0; o < c; o++) bd = Math.min(bd, dist2(i, o)); d2[i] = bd; total += bd; }
      let picked = -1;
      if (total > 0) {
        let t = rnd() * total;
        for (let i = 0; i < m; i++) { t -= d2[i]; if (t <= 0) { picked = i; break; } }
      }
      if (picked < 0) picked = Math.floor(rnd() * m);
      for (let d = 0; d < dim; d++) this.mu[c * dim + d] = pts[sample[picked] * dim + d];
    }
    // Lloyd : 12 passes de recentrage.
    const lab = new Int32Array(m);
    for (let it = 0; it < 12; it++) {
      const sums = new Float64Array(k * dim);
      const counts = new Int32Array(k);
      for (let i = 0; i < m; i++) {
        let best = 0, bd = dist2(sample[i], 0);
        for (let c = 1; c < k; c++) { const dd = dist2(sample[i], c); if (dd < bd) { bd = dd; best = c; } }
        lab[i] = best;
        counts[best]++;
        for (let d = 0; d < dim; d++) sums[best * dim + d] += pts[sample[i] * dim + d];
      }
      let moved = 0;
      for (let c = 0; c < k; c++) {
        if (!counts[c]) continue;
        for (let d = 0; d < dim; d++) {
          const v = sums[c * dim + d] / counts[c];
          moved += Math.abs(v - this.mu[c * dim + d]);
          this.mu[c * dim + d] = v;
        }
      }
      if (moved < 1e-3) break;
      void it;
    }
    // Variances diagonales : variance réelle, plancher par dimension, et étendue (dist entre centres / 3)².
    const counts = new Int32Array(k);
    for (let i = 0; i < m; i++) counts[lab[i]]++;
    for (let c = 0; c < k; c++) {
      for (let d = 0; d < dim; d++) {
        let s = 0;
        for (let i = 0; i < m; i++) if (lab[i] === c) s += (pts[sample[i] * dim + d] - this.mu[c * dim + d]) ** 2;
        const v = counts[c] ? s / counts[c] : this.floors[d] ** 2;
        // Écart minimal aux autres centres : une composante couvre au moins un tiers de l'intervalle.
        let md = Infinity;
        for (let o = 0; o < k; o++) if (o !== c) md = Math.min(md, Math.abs(this.mu[c * dim + d] - this.mu[o * dim + d]));
        const cover = Number.isFinite(md) ? (Math.min(md, 0.3) / 3) ** 2 : 0;
        this.sd[c * dim + d] = Math.sqrt(Math.max(this.floors[d] ** 2, v, cover));
      }
    }
  }

  /** −log N(x) de la meilleure composante : coût de données. */
  cost(x: Float64Array, off: number): number {
    const { dim, k, mu, sd } = this;
    let best = Infinity;
    const w = k && this.cnt ? 1 / k : 1;
    for (let c = 0; c < k; c++) {
      let ll = 0;
      for (let d = 0; d < dim; d++) {
        const s = sd[c * dim + d];
        const z = (x[off + d] - mu[c * dim + d]) / s;
        ll += z * z + Math.log(2 * Math.PI * s * s);
        if (ll > best) break;
      }
      if (ll < best) best = ll + Math.log(w);
    }
    return Number.isFinite(best) ? best : 1e6;
  }
}

/* ──────────────────────────────────────── Moteur ─────────────────────────────────────────── */

export function eraseBackground(
  channels: [Uint8Array, Uint8Array, Uint8Array],
  grayWork: Gray,
  opts: EraserOptions = {},
): EraserResult {
  const [Rw, Gw, Bw] = channels;
  const { width: w, height: h } = grayWork;
  const n = w * h;
  const gray = medianBlur5(grayWork);
  const grad = sobel(gray);
  const edges = canny(gray, 40, 100, grad);
  const { model: bg, bgTile, isBg, tile, gw, gh } = localBackgroundModel(Rw, Gw, Bw, w, h);
  const chromaT = opts.chroma ?? 0.065;

  // Écart-type local (rayon 2) du gris, par images intégrales : grain du support, texture du métal.
  const I1 = new Float64Array((w + 1) * (h + 1)), I2 = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let a = 0, b = 0;
    for (let x = 0; x < w; x++) {
      const v = gray.data[y * w + x];
      a += v; b += v * v;
      I1[(y + 1) * (w + 1) + x + 1] = I1[y * (w + 1) + x + 1] + a;
      I2[(y + 1) * (w + 1) + x + 1] = I2[y * (w + 1) + x + 1] + b;
    }
  }
  const sdAt = (x: number, y: number) => {
    const x0 = Math.max(0, x - 2), x1 = Math.min(w, x + 3), y0 = Math.max(0, y - 2), y1 = Math.min(h, y + 3);
    const k = (x1 - x0) * (y1 - y0);
    const s1 = I1[y1 * (w + 1) + x1] - I1[y0 * (w + 1) + x1] - I1[y1 * (w + 1) + x0] + I1[y0 * (w + 1) + x0];
    const s2 = I2[y1 * (w + 1) + x1] - I2[y0 * (w + 1) + x1] - I2[y1 * (w + 1) + x0] + I2[y0 * (w + 1) + x0];
    const m = s1 / k;
    return Math.sqrt(Math.max(0, s2 / k - m * m));
  };

  // Seuils locaux par tuile de fond (90e centile de l'écart au modèle), hérités de v1 : ils calibrent
  // les GRAINES uniquement ; la coupe minimale décide ensuite sans seuil.
  const q90 = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor((v.length - 1) * 0.75)] : NaN);
  const med50 = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : NaN);
  const devT = new Float64Array(gw * gh).fill(NaN), texT = new Float64Array(gw * gh).fill(NaN);
  for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
    const k = ty * gw + tx;
    let inner = !!isBg[k];
    for (let dy = -1; dy <= 1 && inner; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = ty + dy, xx = tx + dx;
      if (yy >= 0 && xx >= 0 && yy < gh && xx < gw && !isBg[yy * gw + xx]) { inner = false; break; }
    }
    if (!inner) continue;
    const dv: number[] = [], tv: number[] = [];
    for (let y = ty * tile; y < Ty(ty, tile, h); y += 2) for (let x = tx * tile; x < Ty(tx, tile, w); x += 2) {
      const i = y * w + x;
      const e = bg(x, y);
      const le = e[0] + e[1] + e[2] + 1, lp = Rw[i] + Gw[i] + Bw[i] + 1;
      const d = Math.abs(lp / le - 1);
      const dc = Math.abs(Rw[i] / lp - e[0] / le) + Math.abs(Gw[i] / lp - e[1] / le) + Math.abs(Bw[i] / lp - e[2] / le);
      if (d > 0.5 || dc > 0.04) continue;
      dv.push(d);
      tv.push(sdAt(x, y));
    }
    if (dv.length >= 8) { devT[k] = q90(dv); texT[k] = q90(tv); }
  }
  const fillThresh = (arr: Float64Array) => {
    const all = Array.from(arr).filter(Number.isFinite);
    const glob = all.length ? med50(all) : 0;
    const out = Float64Array.from(arr);
    for (let k = 0; k < arr.length; k++) {
      if (Number.isFinite(arr[k])) continue;
      const tx = k % gw, ty = (k - tx) / gw;
      let v = NaN;
      for (let rad = 1; rad <= 4 && !Number.isFinite(v); rad++) {
        const near: number[] = [];
        for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
          const yy = ty + dy, xx = tx + dx;
          if (yy >= 0 && xx >= 0 && yy < gh && xx < gw && Number.isFinite(arr[yy * gw + xx])) near.push(arr[yy * gw + xx]);
        }
        if (near.length) v = med50(near);
      }
      out[k] = Number.isFinite(v) ? v : glob;
    }
    return out;
  };
  const devL = fillThresh(devT), texL = fillThresh(texT);
  const tileField = (arr: Float64Array, x: number, y: number) => {
    const fx = Math.min(gw - 1, Math.max(0, x / tile - 0.5)), fy = Math.min(gh - 1, Math.max(0, y / tile - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1);
    const ax = fx - x0, ay = fy - y0;
    return (arr[y0 * gw + x0] * (1 - ax) + arr[y0 * gw + x1] * ax) * (1 - ay) + (arr[y1 * gw + x0] * (1 - ax) + arr[y1 * gw + x1] * ax) * ay;
  };

  /* Échelle de coupe : la coupe minimale coûte O(n) à O(n^2) ; on la résout à mi-taille
     (≤ 600 px de côté), puis le masque est agrandi et affiné par refineMaskEdges. */
  const cutScale = Math.min(1, 600 / Math.max(w, h));
  const sc = (src: Uint8Array) => resizeArea({ data: src, width: w, height: h }, cutScale);
  const R = sc(Rw), G = sc(Gw), B = sc(Bw);
  // Bruit de capteur tué avant toute décision : le grain d'un fond sombre ou texturé fait varier le
  // ratio au fond de ±0,05 par pixel, ce qui transforme des miettes de bruit en graines objet et
  // empoisonne le GMM. Un médian 5×5 par canal (les bords restent nets) suffit.
  const Rb = medianBlur5(R), Gb = medianBlur5(G), Bb = medianBlur5(B);
  
  const grayS = sc(gray.data);
  const cw = R.width, chh = R.height, cn = cw * chh;
  const Rc = Rb, Gc = Gb, Bc = Bb;

  /* Caractéristiques : R, V, B normalisés + écart de luminance au fond local (sépare métal / ombre). */
  const DIM = 4;
  const feat = new Float64Array(cn * DIM);
  const FLOORS = [0.012, 0.012, 0.012, 0.06];
  const lumPx = new Float64Array(cn);
  const ratioPx = new Float64Array(cn);
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    const i = y * cw + x;
    const wx = Math.min(w - 1, x / cutScale), wy = Math.min(h - 1, y / cutScale);
    const e = bg(wx, wy);
    const le = e[0] + e[1] + e[2] + 1;
    const lp = Rc.data[i] + Gc.data[i] + Bc.data[i] + 1;
    feat[i * DIM] = Rc.data[i] / 255;
    feat[i * DIM + 1] = Gc.data[i] / 255;
    feat[i * DIM + 2] = Bc.data[i] / 255;
    feat[i * DIM + 3] = Math.max(-1, Math.min(1, Math.log(lp / le))) * 2;
    lumPx[i] = le;
    ratioPx[i] = lp / le;
  }
  // Chromaticité locale vs fond attendu.
  const dcPx = new Float64Array(cn);
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    const i = y * cw + x;
    const wx = Math.min(w - 1, x / cutScale), wy = Math.min(h - 1, y / cutScale);
    const e = bg(wx, wy);
    const le = lumPx[i];
    const lp = Rc.data[i] + Gc.data[i] + Bc.data[i] + 1;
    dcPx[i] = Math.abs(Rc.data[i] / lp - e[0] / le) + Math.abs(Gc.data[i] / lp - e[1] / le) + Math.abs(Bc.data[i] / lp - e[2] / le);
  }
  // Texture à la taille de coupe (gradient simple) et tuile de fond.
  const texPx = new Float64Array(cn);
  {
    const g = grayS.data;
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      const v = g[i];
      texPx[i] = 0.5 * (Math.abs(x > 0 ? v - g[i - 1] : 0) + Math.abs(y > 0 ? v - g[i - cw] : 0));
    }
  }
  const tileBgPx = new Uint8Array(cn);
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    tileBgPx[y * cw + x] = bgTile(Math.min(w - 1, x / cutScale), Math.min(h - 1, y / cutScale)) ? 1 : 0;
  }

  /* Graines : fond sûr (tuile de fond, moitié des marges v1), objet sûr (écarts nets × 1,2
     ou texture nette au-dessus du grain du fond). Trop peu de graines → marges relaxées. */
  const seedFgOf = (relax: number) => {
    const s = new Uint8Array(cn);
    for (let i = 0; i < cn; i++) {
      const y = (i / cw) | 0, x = i % cw;
      const dHi = tileField(devL, Math.min(w - 1, x / cutScale), Math.min(h - 1, y / cutScale));
      const tHi = tileField(texL, Math.min(w - 1, x / cutScale), Math.min(h - 1, y / cutScale));
      const brighterT = opts.brighter ?? Math.max(1.2, 1 + 2.2 * dHi * relax);
      // Nettement plus sombre que le fond attendu : au-dessous de (0,72 − 3×grain du fond), borné.
      // Un métal gris (ratio ≈ 0,65) sur papier blanc devient ainsi graine d'objet ; l'ombre portée
      // lisse (ratio > 0,7) reste du côté inconnu, à départager par les GMM puis par shadow-cut.
      const darkerT = Math.min(0.78, Math.max(0.15, 0.78 - 2.6 * dHi * relax));
      const textureT = opts.texture ?? Math.max(5, 1.7 * tHi * relax);
      if (ratioPx[i] > brighterT || ratioPx[i] < darkerT) { s[i] = 1; continue; }
      if (dcPx[i] > chromaT * relax) { s[i] = 1; continue; }
      if ((ratioPx[i] < 0.95 || dcPx[i] > chromaT / 2) && texPx[i] > textureT) { s[i] = 1; }
    }
    return s;
  };
  const seedBgOf = (relax: number) => {
    const s = new Uint8Array(cn);
    for (let i = 0; i < cn; i++) {
      const y = (i / cw) | 0, x = i % cw;
      const dHi = tileField(devL, Math.min(w - 1, x / cutScale), Math.min(h - 1, y / cutScale));
      if (!tileBgPx[i]) continue;
      if (Math.abs(ratioPx[i] - 1) < Math.max(0.04, 0.9 * dHi * relax) && dcPx[i] < 0.45 * chromaT) s[i] = 1;
    }
    return s;
  };
  let seedFg = seedFgOf(1);
  if (seedFg.reduce((a, b) => a + b, 0) < Math.max(2000, cn * 0.01)) seedFg = seedFgOf(0.66);
  let seedBg = seedBgOf(1);
  let nBg = seedBg.reduce((a, b) => a + b, 0);
  if (nBg < Math.max(400, cn * 0.01)) { seedBg = seedBgOf(0.66); nBg = seedBg.reduce((a, b) => a + b, 0); }
  if (!nBg) for (let i = 0; i < cn; i++) seedBg[i] = tileBgPx[i];
  let nFg = 0;
  for (let i = 0; i < cn; i++) nFg += seedFg[i];
  if (!nFg) {
    // Aucune graine objet : le fond est la scène entière ; masque vide (l'appelant l'annonce).
    const mask0 = new Uint8Array(n);
    const c = bg(w / 2, h / 2);
    return { mask: mask0, gray, edges, bgAt: bg, background: [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])] };
  }

  /* Ombre portée lisse : SÉMANTIQUE v1 redéfinie topologiquement. Une zone lisse (grain du fond),
     un peu plus sombre que le fond attendu, de même teinte, est du fond si elle est joignable depuis
     le bord de l'image en ne traversant ni graine objet ni fort gradient (la pénombre de l'ombre
     dégrade doucement : le flot passe ; le bord net métal / fond, lui, bloque). Ces pixels deviennent
     graines FOND dures, l'ombre n'entre donc jamais dans le GMM objet. */
  {
    const pseudo = new Uint8Array(cn);
    for (let i = 0; i < cn; i++) {
      if (seedBg[i] || seedFg[i]) continue;
      const x = i % cw, y = (i / cw) | 0;
      const tT = tileField(texL, Math.min(w - 1, x / cutScale), Math.min(h - 1, y / cutScale));
      const lisse = texPx[i] < Math.max(2.5, 1.5 * tT);
      // Pas de mur près des graines objet : le médian 5×5 fait déborder la couleur de l'objet de
      // 2 px dans l'ombre, et le mur de 2 px autour de ces fausses graines rendait l'ombre lisse
      // collée à la lame inatteignable. Un vrai bord a un fort gradient : il rate le test lisse
      // et n'est jamais pseudo, le bord de l'objet reste protégé sans mur.
      if (lisse && ratioPx[i] >= 0.5 && ratioPx[i] < 1.0 && dcPx[i] < 0.45 * chromaT) pseudo[i] = 1;
    }
    // Flot depuis le bord de l'image : traverse les graines fond et les pseudo, jamais le reste.
    const visited = new Uint8Array(cn);
    const queue: number[] = [];
    const lumaOf = (i: number) => 0.3 * Rc.data[i] + 0.59 * Gc.data[i] + 0.11 * Bc.data[i];
    const push = (i: number, p = -1) => {
      if (visited[i]) return;
      if (!(seedBg[i] || pseudo[i])) return;
      // Le peel ne franchit que des gradients d'image lents : en pénombre
      // d'ombre la luminance dérive de ~2-4 niveaux/px, alors qu'un bord
      // d'objet net saute de 15-40 niveaux/px et doit bloquer le flot. Le
      // modèle de fond étant par tuiles, son ratio saute aux frontières de
      // tuiles : on ne peut donc pas utiliser le ratio comme garde ici.
      if (p >= 0 && Math.abs(lumaOf(i) - lumaOf(p)) > 7) return;
      visited[i] = 1;
      queue.push(i);
      if (pseudo[i]) seedBg[i] = 1;
    };
    for (let x = 0; x < cw; x++) { push(x); push((chh - 1) * cw + x); }
    for (let y = 0; y < chh; y++) { push(y * cw); push(y * cw + cw - 1); }
    for (let k = 0; k < queue.length; k++) {
      const i = queue[k], x = i % cw;
      if (x > 0) push(i - 1, i);
      if (x < cw - 1) push(i + 1, i);
      if (i >= cw) push(i - cw, i);
      if (i < cn - cw) push(i + cw, i);
    }
    nBg = 0;
    for (let i = 0; i < cn; i++) nBg += seedBg[i];
  }

  /* GMM : appris sur les graines, raffinés sur la coupe obtenue (2 passes). */
  const pack = (select: Uint8Array) => {
    const count = select.reduce((a, b) => a + b, 0);
    const pts = new Float64Array(count * DIM);
    let j = 0;
    for (let i = 0; i < cn; i++) if (select[i]) { for (let d = 0; d < DIM; d++) pts[j * DIM + d] = feat[i * DIM + d]; j++; }
    return { pts, count };
  };
  const gmmBg = new Gmm(FLOORS), gmmFg = new Gmm(FLOORS);
  let packBg = pack(seedBg), packFg = pack(seedFg);
  gmmBg.learn(packBg.pts, packBg.count);
  gmmFg.learn(packFg.pts, packFg.count);

  /* Coût de frontière : V(p,q) = λ·exp(−β·||Δc||²)·(1 − 0,7·bord de Canny sur p ou q),
     λ = 9, β = 1/(2·moyenne des ||Δc||²). */
  const pairsH = chh * (cw - 1), pairsV = (chh - 1) * cw, nPairs = pairsH + pairsV;
  const cap = new Float64Array(2 * nPairs);
  let beta = 1;
  {
    let mean = 0;
    for (let i = 0; i < cn; i++) { /* pas de couleur locale ici : moyenne calculée ci-dessous */ }
    const acc: number[] = [];
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw - 1; x++) {
      const i = y * cw + x;
      let dd = 0;
      for (let d = 0; d < 3; d++) dd += (feat[i * DIM + d] - feat[(i + 1) * DIM + d]) ** 2;
      acc.push(dd);
    }
    for (let y = 0; y < chh - 1; y++) for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      let dd = 0;
      for (let d = 0; d < 3; d++) dd += (feat[i * DIM + d] - feat[(i + cw) * DIM + d]) ** 2;
      acc.push(dd);
    }
    mean = acc.length ? acc.reduce((a, b) => a + b, 0) / acc.length : 1e-3;
    beta = 1 / (2 * Math.max(1e-4, mean));
    const LAM = 9;
    // Canny à la taille de coupe : affaiblit la frontière sur les bords détectés (le métal y tranche).
    const grayCut = { data: grayS.data, width: cw, height: chh };
    const sobC = sobel(grayCut);
    const magC = new Float64Array(cn);
    for (let i = 0; i < cn; i++) magC[i] = Math.abs(sobC.dx[i]) + Math.abs(sobC.dy[i]);
    const edgeP = (i: number) => 1 - 0.7 * Math.min(1, Math.max(magC[i], 0) / 180);
    let k = 0;
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw - 1; x++) {
      const i = y * cw + x;
      let dd = 0;
      for (let d = 0; d < 3; d++) dd += (feat[i * DIM + d] - feat[(i + 1) * DIM + d]) ** 2;
      const c = LAM * Math.exp(-beta * dd) * Math.max(edgeP(i), edgeP(i + 1));
      cap[2 * k] = c;
      cap[2 * k + 1] = c;
      k++;
    }
    for (let y = 0; y < chh - 1; y++) for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      let dd = 0;
      for (let d = 0; d < 3; d++) dd += (feat[i * DIM + d] - feat[(i + cw) * DIM + d]) ** 2;
      const c = LAM * Math.exp(-beta * dd) * Math.max(edgeP(i), edgeP(i + cw));
      cap[2 * k] = c;
      cap[2 * k + 1] = c;
      k++;
    }
  }

  /* Deux passes GrabCut : coupe, réapprentissage des GMM sur la segmentation, nouvelle coupe. */
  let labels: Uint8Array = new Uint8Array(cn);
  for (let pass = 0; pass < 2; pass++) {
    const cut = new GridCut(cw, chh, cap);
    for (let i = 0; i < cn; i++) {
      if (seedBg[i]) { cut.seedBg(i); continue; }
      if (seedFg[i]) { cut.seedFg(i); continue; }
      const dFg = gmmFg.cost(feat, i * DIM);
      const dBg = gmmBg.cost(feat, i * DIM);
      // −log N(x) est négatif quand la densité dépasse 1 : le graphe de flot exige des capacités
      // ≥ 0. Décaler les deux coûts d'un même minimum par pixel (même coût de toute affectation)
      // ramène les capacités en terrain positif sans changer la coupe optimale.
      const sh = Math.min(dBg, dFg, 0);
      cut.setData(i, dBg - sh, dFg - sh);
    }
    cut.run();
    labels = cut.labels();
    let fg = 0;
    for (let i = 0; i < cn; i++) fg += labels[i];
    if (!fg) break; // aucune clé : inutile de raffiner.
    // GMM raffinés : la segmentation remplace les graines (les graines restent des contraintes dures).
    const fgSel = new Uint8Array(cn), bgSel = new Uint8Array(cn);
    for (let i = 0; i < cn; i++) { (labels[i] ? fgSel : bgSel)[i] = 1; }
    packFg = pack(fgSel);
    packBg = pack(bgSel);
    gmmFg.learn(packFg.pts, packFg.count);
    gmmBg.learn(packBg.pts, packBg.count);
  }

  /* Agrandissement bilinéaire du masque à la taille de travail. */
  const mask = new Uint8Array(n);
  const inv = 1 / cutScale;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(chh - 1, Math.max(0, (y + 0.5) * cutScale - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(chh - 1, y0 + 1), ay = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(cw - 1, Math.max(0, (x + 0.5) * cutScale - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(cw - 1, x0 + 1), ax = fx - x0;
      const v = (labels[y0 * cw + x0] * (1 - ax) + labels[y0 * cw + x1] * ax) * (1 - ay) +
        (labels[y1 * cw + x0] * (1 - ax) + labels[y1 * cw + x1] * ax) * ay;
      mask[y * w + x] = v >= 0.5 ? 1 : 0;
    }
  }
  void inv;

  /* Nettoyage : fermeture (relie le métal autour des zones lisses), plus grande composante, trous,
     puis ouverture (liserés fins du bord flou de l'ombre, poussières). */
  const r = Math.max(2, Math.round(Math.min(w, h) * 0.004));
  let m2 = morph(morph(mask, w, h, r, true), w, h, r, false);
  keepLargest(m2, w, h);
  fillHoles(m2, w, h);
  m2 = morph(morph(m2, w, h, 2, false), w, h, 2, true);

  const c = bg(w / 2, h / 2);
  return { mask: m2, gray, edges, bgAt: bg, background: [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])] };
}

export { resizeArea };
