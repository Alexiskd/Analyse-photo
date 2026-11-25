/**
 * Profil de hauteur de la lame : pour chaque position X (1 px) entre la butée et la pointe,
 * hauteur du bord des entailles au-dessus du dos, affinée au sous-pixel.
 */
import { at, refine } from './frame.ts';
import { inside } from './segment.ts';
import type { Frame, Mask } from './types.ts';

export function bladeProfile(m: Mask, f: Frame): Float64Array {
  const n = Math.max(0, Math.floor(f.length)) + 1;
  const raw = new Float64Array(n).fill(NaN);
  const tMax = Math.max(20, f.length * 0.6);
  for (let i = 0; i < n; i++) {
    // Entrée dans la clé juste au-dessus du dos.
    let t = 0.5;
    while (t < 6 && !inside(m, ...at(f, i, t))) t += 0.5;
    if (t >= 6) continue;
    // Montée tant qu'on reste dans la clé (trou d'1 px toléré).
    let last = t;
    for (t += 0.5; t < tMax; t += 0.5) {
      if (inside(m, ...at(f, i, t))) last = t;
      else if (t - last > 1) break;
    }
    raw[i] = refine(m, f, i, last + 0.25);
  }
  // Colonnes vides : valeur voisine ; puis médiane glissante sur 3.
  const first = raw.findIndex(Number.isFinite);
  if (first < 0) return raw;
  for (let i = 0; i < n; i++) if (!Number.isFinite(raw[i])) raw[i] = i < first ? raw[first] : raw[i - 1];
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = raw[Math.max(0, i - 1)], b = raw[i], c = raw[Math.min(n - 1, i + 1)];
    out[i] = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
  }
  return out;
}
