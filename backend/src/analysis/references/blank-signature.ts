/**
 * Reconnaissance d'ébauche par base locale (sans API) : signature de forme de la clé, comparée aux ébauches
 * déjà identifiées (l'app apprend à chaque clé dont la référence est connue).
 *
 * Signature, dans le repère de la clé (X tête → pointe, Y dos → entailles), tout divisé par la hauteur de lame H
 * (indépendante de l'échelle de la photo) :
 * - proportions : longueur de tête, longueur de lame, haut et bas de la tête par rapport à la lame ;
 * - contour de la tête : haut et bas, 16 échantillons chacun ;
 * - biseau de la pointe : haut et bas sur les 10 % finaux, 8 échantillons chacun ;
 * - rainures (fraisages) : profil de gris en travers de la lame (moyenne sur 25 → 75 % de la lame), 24 échantillons
 *   centrés-réduits. Les entailles (taille propre à chaque clé) ne sont pas utilisées.
 */
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { Segmentation, keyFrame } from '../mesure/segmentation';
import { shoulderIndex } from '../mesure/key-ends';
import { Gray } from '../mesure/vision';

export interface BlankSignature {
  v: number[];
  /** Taille des blocs (proportions, tête, pointe, rainures) pour la pondération. */
  blocks: [number, number, number, number];
}

const BLOCK_WEIGHTS = [2, 1.2, 0.8, 0.6];
const SIG_VERSION = 1;

const percentile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] : NaN;
};

/** Ré-échantillonne v (valeurs finies) sur m points, interpolation linéaire. */
function resample(v: number[], m: number): number[] {
  const f = v.filter(Number.isFinite);
  if (!f.length) return new Array(m).fill(0);
  return Array.from({ length: m }, (_, i) => {
    const x = (i * (f.length - 1)) / Math.max(1, m - 1);
    const a = Math.floor(x), b = Math.min(f.length - 1, a + 1);
    return f[a] + (f[b] - f[a]) * (x - a);
  });
}

export function blankSignature(seg: Segmentation, gray: Gray): BlankSignature | null {
  const f = keyFrame(seg);
  if (!f) return null;
  const { width: w, height: h, labels, scale } = seg;
  const [ux, uy] = f.u;
  const [nx, ny] = f.n;
  const ox = f.origin[0] * scale, oy = f.origin[1] * scale;
  const sMin = f.xMin * scale, L = (f.xMax - f.xMin) * scale;
  if (!(L > 40)) return null;
  const nb = Math.floor(L) + 1;
  const hi = new Float64Array(nb).fill(-Infinity), lo = new Float64Array(nb).fill(Infinity);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== f.componentId) continue;
      const s = (x - ox) * ux + (y - oy) * uy;
      const t = (x - ox) * nx + (y - oy) * ny;
      const k = Math.min(nb - 1, Math.max(0, Math.floor(s - sMin)));
      if (t > hi[k]) hi[k] = t;
      if (t < lo[k]) lo[k] = t;
    }
  }
  let sh = shoulderIndex(hi, lo, nb);
  if (sh < 0) sh = Math.floor(nb / 3);
  const blade = { hi: [] as number[], lo: [] as number[] };
  for (let k = sh + Math.floor(0.15 * (nb - sh)); k < sh + Math.floor(0.85 * (nb - sh)); k++) {
    if (!Number.isFinite(hi[k])) continue;
    blade.hi.push(hi[k]);
    blade.lo.push(lo[k]);
  }
  const top = percentile(blade.hi, 0.9), bottom = percentile(blade.lo, 0.5);
  const H = top - bottom;
  if (!(H > 3)) return null;
  const norm = (t: number) => (t - bottom) / H;

  // 1) Proportions.
  const headHi = Array.from(hi.subarray(0, sh)).filter(Number.isFinite);
  const headLo = Array.from(lo.subarray(0, sh)).filter(Number.isFinite);
  const props = [sh / H / 4, (nb - sh) / H / 10, norm(Math.max(...headHi)) / 2, norm(Math.min(...headLo))];
  // 2) Contour de la tête.
  const head = [...resample(Array.from(hi.subarray(0, sh), norm), 16).map((v) => v / 2), ...resample(Array.from(lo.subarray(0, sh), norm), 16)];
  // 3) Biseau de la pointe.
  const t0 = nb - Math.max(4, Math.floor(0.1 * (nb - sh)));
  const tip = [...resample(Array.from(hi.subarray(t0), norm), 8), ...resample(Array.from(lo.subarray(t0), norm), 8)];
  // 4) Rainures : gris moyen en travers de la lame (photo pleine résolution), centré-réduit.
  const prof: number[] = [];
  const g = gray.data;
  for (let j = 0; j < 24; j++) {
    const t = bottom + ((j + 0.5) / 24) * H * 0.85;
    let sum = 0, cnt = 0;
    for (let k = sh + Math.floor(0.25 * (nb - sh)); k < sh + Math.floor(0.75 * (nb - sh)); k += 2) {
      const s = sMin + k;
      const X = Math.round((ox + s * ux + t * nx) / scale), Y = Math.round((oy + s * uy + t * ny) / scale);
      if (X < 0 || Y < 0 || X >= gray.width || Y >= gray.height) continue;
      sum += g[Y * gray.width + X];
      cnt++;
    }
    prof.push(cnt ? sum / cnt : NaN);
  }
  const pf = prof.filter(Number.isFinite);
  const m = pf.reduce((a, b) => a + b, 0) / Math.max(1, pf.length);
  const sd = Math.sqrt(pf.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, pf.length)) || 1;
  const grooves = prof.map((v) => (Number.isFinite(v) ? (v - m) / sd / 4 : 0));
  const v = [...props, ...head, ...tip, ...grooves].map((x) => (Number.isFinite(x) ? Math.round(x * 10000) / 10000 : 0));
  return { v, blocks: [props.length, head.length, tip.length, grooves.length] };
}

/** Distance pondérée entre deux signatures (RMS par bloc, moyenne pondérée des blocs). */
export function signatureDistance(a: BlankSignature, b: BlankSignature): number {
  if (a.v.length !== b.v.length) return Infinity;
  let off = 0, total = 0, wsum = 0;
  a.blocks.forEach((n, bi) => {
    let s = 0;
    for (let i = off; i < off + n; i++) s += (a.v[i] - b.v[i]) ** 2;
    total += BLOCK_WEIGHTS[bi] * Math.sqrt(s / n);
    wsum += BLOCK_WEIGHTS[bi];
    off += n;
  });
  return total / wsum;
}

/** Score de ressemblance 0 → 100 % à partir de la distance. */
export const similarity = (d: number) => Math.round(100 * Math.exp(-d / 0.15));

// ---------- Base locale (fichier JSON) ----------

interface Sample { sig: BlankSignature; face: 'recto' | 'verso'; at: string }
interface Entry { reference: string; brand: string | null; samples: Sample[] }
interface Db { version: number; blanks: Record<string, Entry> }

export interface BlankMatch {
  reference: string;
  brand: string | null;
  distance: number;
  /** Ressemblance 0 → 100 %. */
  score: number;
  samples: number;
}

const MAX_SAMPLES = 20;
const dbPath = () => process.env.BLANKS_DB || join(process.cwd(), 'data', 'blanks.json');

export class BlankBase {
  private db: Db | null = null;

  private async load(): Promise<Db> {
    if (this.db) return this.db;
    try {
      const raw = JSON.parse(await fs.readFile(dbPath(), 'utf8')) as Db;
      this.db = raw?.version === SIG_VERSION && raw.blanks ? raw : { version: SIG_VERSION, blanks: {} };
    } catch {
      this.db = { version: SIG_VERSION, blanks: {} };
    }
    return this.db;
  }

  private async save() {
    if (!this.db) return;
    try {
      await fs.mkdir(dirname(dbPath()), { recursive: true });
      await fs.writeFile(dbPath(), JSON.stringify(this.db));
    } catch (e) {
      console.warn(`[ébauches] base non enregistrée : ${(e as Error).message}`);
    }
  }

  async list(): Promise<Array<{ reference: string; brand: string | null; samples: number }>> {
    const db = await this.load();
    return Object.values(db.blanks).map((e) => ({ reference: e.reference, brand: e.brand, samples: e.samples.length }));
  }

  /** Ajoute une signature à l'ébauche (les plus anciennes au-delà de 20 sont retirées). */
  async learn(reference: string, brand: string | null, sig: BlankSignature, face: 'recto' | 'verso'): Promise<number> {
    const db = await this.load();
    const key = reference.trim().toUpperCase();
    const e = (db.blanks[key] ??= { reference: reference.trim(), brand, samples: [] });
    if (brand) e.brand = brand;
    e.samples.push({ sig, face, at: new Date().toISOString() });
    if (e.samples.length > MAX_SAMPLES) e.samples.splice(0, e.samples.length - MAX_SAMPLES);
    await this.save();
    return e.samples.length;
  }

  async remove(reference: string): Promise<boolean> {
    const db = await this.load();
    const key = reference.trim().toUpperCase();
    if (!db.blanks[key]) return false;
    delete db.blanks[key];
    await this.save();
    return true;
  }

  /** Ébauches les plus proches (meilleure signature de chaque ébauche), triées. */
  async match(sig: BlankSignature, limit = 5): Promise<BlankMatch[]> {
    const db = await this.load();
    const out: BlankMatch[] = [];
    for (const e of Object.values(db.blanks)) {
      let best = Infinity;
      for (const s of e.samples) best = Math.min(best, signatureDistance(sig, s.sig));
      if (Number.isFinite(best)) out.push({ reference: e.reference, brand: e.brand, distance: Math.round(best * 10000) / 10000, score: similarity(best), samples: e.samples.length });
    }
    return out.sort((a, b) => a.distance - b.distance).slice(0, limit);
  }

  /** Remplace toute la base (import). */
  async replace(data: Db): Promise<void> {
    this.db = data?.version === SIG_VERSION && data.blanks ? data : { version: SIG_VERSION, blanks: {} };
    await this.save();
  }

  async export(): Promise<Db> {
    return this.load();
  }
}

/** Base partagée par les contrôleurs. */
export const blankBase = new BlankBase();
/** Seuil de reconnaissance automatique (ressemblance minimale pour proposer l'ébauche sans référence lue). */
export const RECOGNITION_MIN_SCORE = Number(process.env.BLANK_MIN_SCORE ?? 80);
