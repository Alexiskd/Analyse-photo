import { randomInt } from 'node:crypto';

export interface Quadratic {
  a: number;
  b: number;
  c: number;
}

/**
 * Équation du second degré a·t² + b·t + c = 0 tirée au hasard pour chaque photo (entiers, Δ > 0) :
 * a ∈ [1, 3], b ∈ [4, 15], c ∈ [1, b²/4a[ → deux racines réelles distinctes, non nulles.
 */
export function randomQuadratic(): Quadratic {
  const a = randomInt(1, 4);
  const b = randomInt(4, 16);
  const cMax = Math.ceil((b * b) / (4 * a)) - 1; // Δ = b² − 4ac > 0
  const c = randomInt(1, Math.max(2, cMax + 1));
  return { a, b, c };
}

/** Racines réelles (valeur absolue) : 1re → facteur de l'échelle X, 2e → facteur de l'échelle Y. */
export function rootFactors({ a, b, c }: Quadratic): { x: number; y: number } | null {
  const delta = b * b - 4 * a * c;
  if (!a || delta < 0) return null;
  const r1 = (-b + Math.sqrt(delta)) / (2 * a);
  const r2 = (-b - Math.sqrt(delta)) / (2 * a);
  return { x: Math.abs(r1), y: Math.abs(r2) };
}
