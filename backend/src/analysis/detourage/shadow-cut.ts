/**
 * Retrait de l'ombre portée (inclinaison de la caméra) gardée par la gomme de fond, avec un perceptron qui apprend
 * à chaque photo.
 *
 * L'ombre est une copie décalée de la clé : une bande LISSE (pas de texture de métal), collée au bord de la clé, de
 * même épaisseur tout le long, séparée du métal par un bord net (l'arête de la lame). Méthode :
 * 1. axe principal de la clé (ACP du masque) : u le long de la clé, n en travers ;
 * 2. pour chaque colonne le long de u et chaque côté (±n), on part du bord extérieur du découpage vers l'intérieur ;
 *    chaque coupe possible c (0 < c ≤ 45 % de l'épaisseur) est notée par le perceptron sur 7 caractéristiques
 *    (bande extérieure lisse ? bord net ? écart de gris ?…) ; la meilleure coupe de score > 0 est retenue, sinon aucune ;
 * 3. consensus le long de la clé : un côté n'est coupé que si la majorité des colonnes y trouvent une bande
 *    d'épaisseur régulière, d'au moins 3 px et 6 % de l'épaisseur de la clé (l'ombre est la même partout ; les dents, irrégulières, ne passent pas) ; l'épaisseur
 *    est lissée par médiane glissante ;
 * 4. la bande est retirée du masque.
 * Apprentissage (perceptron structuré, auto-supervisé) : la coupe retenue par le consensus sert d'étiquette à chaque
 * colonne ; quand le perceptron seul aurait choisi autre chose, ses poids sont corrigés. L'avis de l'utilisateur
 * (ombre restée / clé rognée) déplace le seuil.
 */
import { Gray } from '../mesure/vision';

export const SHADOW_FEATURES = ['biais', 'texture bande/métal', 'bord net', 'uniformité bande/métal', 'écart de gris', 'épaisseur relative', 'proximité du fond'];
/** Poids de départ (avant tout apprentissage) : bande lisse et uniforme, bord net, bande fine. */
export const SHADOW_PRIOR = [-0.6, -1.4, 2.2, -0.8, 1.0, -1.2, 0];

export interface SideReport {
  side: 'plus' | 'moins';
  cut: boolean;
  /** Épaisseur médiane retirée (px de travail) et part des colonnes où une bande a été trouvée. */
  thicknessPx: number;
  coverage: number;
  /** Régularité : écart interquartile / médiane des épaisseurs trouvées. */
  spread: number;
  removedPx: number;
}

export interface ShadowReport {
  sides: SideReport[];
  removedPx: number;
  /** Moyenne des caractéristiques des coupes retenues (paramètres enregistrés pour la photo). */
  features: number[];
  /** Mise à jour des poids proposée par cette photo (à ajouter aux poids du modèle). */
  delta: number[];
  columns: number;
}

const dot = (w: number[], f: number[]) => w.reduce((s, x, i) => s + x * f[i], 0);

/** Texture locale : |gradient| moyen 3×3. */
function textureMap(g: Gray): Float32Array {
  const { data: d, width: w, height: h } = g;
  const grad = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    grad[i] = Math.abs(d[i + 1] - d[i - 1]) + Math.abs(d[i + w] - d[i - w]);
  }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += grad[(y + dy) * w + x + dx];
    out[y * w + x] = s / 9;
  }
  return out;
}

const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[s.length >> 1];
};
const quant = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.round((s.length - 1) * p))] : 0;
};

/**
 * Retire l'ombre du masque (0/1, taille de travail) en place. `weights` : poids du perceptron (SHADOW_PRIOR par défaut).
 */
/**
 * Décision par côté, recalibrée sur les questionnaires du 25 nov. 2026 (cleservia) :
 * - ombre restée sur 2 photos dont la bande était très régulière (écart interquartile 6 à 14 %) mais trouvée sur
 *   17 à 24 % des colonnes seulement → la couverture minimale passe de 50 % à 15 % ;
 * - clé rognée sur 1 photo coupée avec une bande irrégulière (57 %) → la régularité exigée passe de 60 % à 35 %.
 * Ces deux seuils sont réglés ensuite par les avis (réglages de cleservia).
 */
export interface ShadowOptions {
  minCoverage: number;
  maxSpread: number;
}
export const SHADOW_OPTIONS: ShadowOptions = { minCoverage: 0.15, maxSpread: 0.35 };

export function cutShadow(mask: Uint8Array, gray: Gray, weights: number[] = SHADOW_PRIOR, opts: ShadowOptions = SHADOW_OPTIONS): ShadowReport {
  const { width: w, height: h, data: g } = gray;
  const empty: ShadowReport = { sides: [], removedPx: 0, features: SHADOW_PRIOR.map(() => 0), delta: SHADOW_PRIOR.map(() => 0), columns: 0 };
  // 1) Axe principal (ACP), niveaux de gris du métal et du fond.
  let n0 = 0, mx = 0, my = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) { n0++; mx += i % w; my += (i / w) | 0; }
  if (n0 < 200) return empty;
  mx /= n0; my /= n0;
  let sxx = 0, syy = 0, sxy = 0;
  const metalV: number[] = [], bgV: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    const x = i % w, y = (i / w) | 0;
    if (mask[i]) {
      const dx = x - mx, dy = y - my;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
      if ((i & 7) === 0) metalV.push(g[i]);
    } else if ((i & 7) === 0) bgV.push(g[i]);
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const u = [Math.cos(th), Math.sin(th)], n = [-u[1], u[0]];
  const metal = median(metalV), bg = median(bgV);
  const span = Math.max(15, Math.abs(metal - bg));
  const tex = textureMap(gray);

  let sMin = Infinity, sMax = -Infinity, tAbs = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const dx = (i % w) - mx, dy = ((i / w) | 0) - my;
    const s = dx * u[0] + dy * u[1], t = dx * n[0] + dy * n[1];
    if (s < sMin) sMin = s;
    if (s > sMax) sMax = s;
    tAbs = Math.max(tAbs, Math.abs(t));
  }
  const at = (s: number, t: number) => {
    const x = Math.round(mx + s * u[0] + t * n[0]), y = Math.round(my + s * u[1] + t * n[1]);
    return x >= 0 && y >= 0 && x < w && y < h ? y * w + x : -1;
  };
  const cols = Math.floor(sMax) - Math.ceil(sMin) + 1;
  const s0 = Math.ceil(sMin);

  const feats = (gp: number[], tp: number[], c: number, L: number): number[] => {
    const K = Math.max(3, Math.min(8, c));
    const band = gp.slice(0, c), met = gp.slice(c + 1, c + 1 + K);
    const tb = tp.slice(0, c), tm = tp.slice(c + 1, c + 1 + K);
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
    const sd = (v: number[]) => { const m = mean(v); return Math.sqrt(mean(v.map((x) => (x - m) ** 2))); };
    let edge = 0;
    for (let k = Math.max(1, c - 1); k <= Math.min(gp.length - 2, c + 1); k++) edge = Math.max(edge, Math.abs(gp[k + 1] - gp[k - 1]) / 2);
    const mb = mean(band), mm = mean(met);
    return [
      1,
      Math.min(3, mean(tb) / (mean(tm) + 2)),
      Math.min(2, edge / span),
      Math.min(3, sd(band) / (sd(met) + 2)),
      Math.min(2, Math.abs(mm - mb) / span),
      c / L,
      Math.min(2, Math.abs(mb - bg) / span),
    ];
  };

  const sides: SideReport[] = [];
  const delta = SHADOW_PRIOR.map(() => 0);
  const featSum = SHADOW_PRIOR.map(() => 0);
  let featN = 0, updates = 0, removedPx = 0;
  for (const sigma of [1, -1] as const) {
    const edgeT = new Float64Array(cols).fill(NaN), runL = new Float64Array(cols);
    const bandMean = new Float64Array(cols).fill(NaN), metMean = new Float64Array(cols).fill(NaN);
    const best = new Float64Array(cols);
    const colFeats: Array<Array<number[]> | null> = new Array(cols).fill(null);
    for (let k = 0; k < cols; k++) {
      const s = s0 + k;
      // Bord extérieur du découpage de ce côté, puis épaisseur de la partie pleine.
      let te = NaN;
      for (let t = Math.ceil(tAbs) + 1; t >= -tAbs - 1; t--) {
        const i = at(s, sigma * t);
        if (i >= 0 && mask[i]) { te = t; break; }
      }
      if (!Number.isFinite(te)) continue;
      let L = 0, gap = 0;
      const gp: number[] = [], tp: number[] = [];
      for (let d = 0; te - d >= -tAbs - 1; d++) {
        const i = at(s, sigma * (te - d));
        if (i >= 0 && mask[i]) { gap = 0; L = d + 1; } else if (++gap > 2) break;
        gp.push(i >= 0 ? g[i] : bg);
        tp.push(i >= 0 ? tex[i] : 0);
      }
      edgeT[k] = te;
      runL[k] = L;
      if (L < 8) continue;
      const fs: number[][] = [];
      let bc = 0, bs = 0;
      for (let c = 2; c <= Math.floor(0.45 * L); c++) {
        const f = feats(gp, tp, c, L);
        fs[c] = f;
        const sc = dot(weights, f);
        if (sc > bs) { bs = sc; bc = c; }
      }
      best[k] = bc;
      colFeats[k] = fs;
      // Gris moyens bande / métal de la coupe retenue (veto teinte du consensus).
      if (bc > 0) {
        const K = Math.max(3, Math.min(8, bc));
        const band = gp.slice(0, bc), met = gp.slice(bc + 1, bc + 1 + K);
        const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : bg);
        bandMean[k] = mean(band);
        metMean[k] = mean(met);
      }
    }
    // 3) Consensus le long de la clé.
    const valid: number[] = [], found: number[] = [];
    for (let k = 0; k < cols; k++) if (colFeats[k]) { valid.push(k); if (best[k] > 0) found.push(best[k]); }
    const coverage = valid.length ? found.length / valid.length : 0;
    const med = median(found);
    const spread = med > 0 ? (quant(found, 0.75) - quant(found, 0.25)) / med : 1;
    // Une ombre est une vraie bande (≥ 3 px et ≥ 6 % de l'épaisseur) : l'arête brillante d'un ou deux pixels n'en est pas une.
    const runs: number[] = [];
    for (const k of valid) runs.push(runL[k]);
    // Veto teinte : une ombre est du FOND assombri — sa bande est nécessairement plus proche du gris
    // du fond que le métal ne l'est. Une « bande » aussi éloignée du fond que le métal lui-même
    // (lame lisse et uniforme d'une clé grise) n'est pas une ombre : c'est du métal, jamais coupée.
    const mbv: number[] = [], mmv: number[] = [];
    for (const k of valid) if (best[k] > 0 && Number.isFinite(bandMean[k])) { mbv.push(bandMean[k]); mmv.push(metMean[k]); }
    const gapSpan = Math.abs(metal - bg);
    const notShadowHue = mbv.length >= 8 && gapSpan >= 12 &&
      Math.abs(median(mbv) - bg) > 0.85 * Math.max(1, Math.abs(median(mmv) - bg));
    const cut = !notShadowHue && coverage >= opts.minCoverage && med >= Math.max(3, 0.06 * median(runs)) && spread <= opts.maxSpread;
    const final = new Float64Array(cols);
    if (cut) {
      const R = 10;
      for (let k = 0; k < cols; k++) {
        if (!colFeats[k]) continue;
        const win: number[] = [];
        for (let j = Math.max(0, k - R); j <= Math.min(cols - 1, k + R); j++) if (colFeats[j]) win.push(best[j]);
        // Consensus local ; s'il manque (bande trouvée sur peu de colonnes mais très régulière), l'épaisseur médiane du
        // côté : l'ombre est une copie décalée de la clé, de même épaisseur partout.
        const local = median(win);
        const m = local >= 2 ? local : med;
        // Colonne cohérente avec le consensus : sa propre coupe ; sinon l'épaisseur du consensus.
        final[k] = m >= 2 ? (best[k] > 0 && Math.abs(best[k] - m) <= Math.max(2, 0.4 * m) ? best[k] : m) : 0;
        final[k] = Math.min(final[k], Math.floor(0.45 * runL[k]));
      }
    }
    // Apprentissage auto-supervisé : étiquette = coupe du consensus, SEULEMENT sur un côté coupé. Un côté sans consensus
    // n'enseigne plus « ne pas couper » à toutes ses colonnes : c'est ce qui faisait dériver le modèle vers « jamais
    // couper » alors que l'utilisateur signalait de l'ombre restée.
    for (let k = 0; k < cols && cut; k++) {
      const fs = colFeats[k];
      if (!fs) continue;
      const target = Math.round(final[k]);
      const pred = best[k];
      if (target > 0 && fs[target]) { featSum.forEach((_, i) => (featSum[i] += fs[target][i])); featN++; }
      if (target === pred) continue;
      const ft = target > 0 && fs[target] ? fs[target] : null;
      const fp = pred > 0 ? fs[pred] : null;
      for (let i = 0; i < delta.length; i++) delta[i] += (ft ? ft[i] : 0) - (fp ? fp[i] : 0);
      updates++;
    }
    // 4) Retrait de la bande.
    let removed = 0;
    if (cut) {
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const dx = (i % w) - mx, dy = ((i / w) | 0) - my;
        const k = Math.round(dx * u[0] + dy * u[1]) - s0;
        if (k < 0 || k >= cols || !(final[k] > 0) || !Number.isFinite(edgeT[k])) continue;
        const depth = edgeT[k] - sigma * (dx * n[0] + dy * n[1]);
        if (depth >= -0.5 && depth < final[k] - 0.5) { mask[i] = 0; removed++; }
      }
    }
    removedPx += removed;
    sides.push({ side: sigma > 0 ? 'plus' : 'moins', cut, thicknessPx: Math.round(med * 10) / 10, coverage: Math.round(coverage * 100) / 100, spread: Math.round(spread * 100) / 100, removedPx: removed });
  }
  // Pas d'apprentissage moyen par colonne corrigée (taux 0,05), borné.
  const lr = updates ? 0.05 / Math.sqrt(updates) : 0;
  return {
    sides,
    removedPx,
    features: featSum.map((v) => (featN ? Math.round((v / featN) * 1000) / 1000 : 0)),
    delta: delta.map((v) => Math.max(-0.2, Math.min(0.2, v * lr))),
    columns: cols,
  };
}
