/**
 * Super-résolution par réseaux de neurones, en TypeScript pur (sans module natif, sans carte graphique, sans API) :
 *  - FSRCNN (Dong et al., 2016 ; poids : github.com/Saafke/FSRCNN_Tensorflow, licence Apache-2.0) ;
 *  - ESPCN  (Shi et al., 2016 ; poids : github.com/fannymonori/TF-ESPCN, licence Apache-2.0).
 * Ce sont les modèles du module dnn_superres d'OpenCV, rapides sur processeur. Les graphes TensorFlow figés (.pb,
 * backend/models/superres) sont lus par un petit décodeur protobuf ; le calcul (convolutions, PReLU, ReLU, tanh,
 * depth-to-space) est réécrit ici, couche par couche, à l'identique du graphe.
 *
 * Comme dans OpenCV : la photo passe en YCrCb, le réseau agrandit la luminance Y (0..1), Cr et Cb sont agrandis en
 * bicubique. Moteur « moyenne » : moyenne des luminances FSRCNN et ESPCN (chaque réseau a ses défauts propres, la
 * moyenne garde ce qu'ils ont en commun : le vrai bord).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

export type ModeleSR = 'fsrcnn' | 'espcn';
export type MoteurSR = ModeleSR | 'moyenne';

interface Tenseur {
  shape: number[];
  data: Float32Array;
}

// ---- Décodeur protobuf minimal (GraphDef → constantes nommées + suite d'opérations) ----

function varint(b: Uint8Array, i: number): [number, number] {
  let r = 0, s = 0, c: number;
  do {
    c = b[i++];
    r += (c & 0x7f) * 2 ** s;
    s += 7;
  } while (c >= 0x80);
  return [r, i];
}

type Champ = { f: number; w: number; v: number | Uint8Array };
function champs(b: Uint8Array): Champ[] {
  const out: Champ[] = [];
  let i = 0;
  while (i < b.length) {
    let k: number;
    [k, i] = varint(b, i);
    const f = Math.floor(k / 8), w = k & 7;
    if (w === 0) {
      let v: number;
      [v, i] = varint(b, i);
      out.push({ f, w, v });
    } else if (w === 1) {
      out.push({ f, w, v: b.subarray(i, i + 8) });
      i += 8;
    } else if (w === 2) {
      let l: number;
      [l, i] = varint(b, i);
      out.push({ f, w, v: b.subarray(i, i + l) });
      i += l;
    } else if (w === 5) {
      out.push({ f, w, v: b.subarray(i, i + 4) });
      i += 4;
    } else throw new Error(`protobuf : type de champ ${w} non géré`);
  }
  return out;
}

const texte = (v: Champ['v']) => new TextDecoder().decode(v as Uint8Array);
const flottants = (v: Uint8Array) => {
  const c = new Uint8Array(v); // copie alignée
  return new Float32Array(c.buffer, 0, c.length >> 2);
};

function tenseur(b: Uint8Array): Tenseur {
  let shape: number[] = [];
  let data: Float32Array | null = null;
  const vals: number[] = [];
  for (const c of champs(b)) {
    if (c.f === 2) shape = champs(c.v as Uint8Array).filter((d) => d.f === 2).map((d) => (champs(d.v as Uint8Array).find((x) => x.f === 1)?.v as number) ?? 0);
    else if (c.f === 4) data = flottants(c.v as Uint8Array);
    else if (c.f === 5) {
      const f = flottants(c.v as Uint8Array);
      for (const x of f) vals.push(x);
    }
  }
  const n = shape.reduce((a, d) => a * d, 1);
  if (!data) data = new Float32Array(vals.length === 1 && n > 1 ? new Array(n).fill(vals[0]) : vals);
  return { shape, data };
}

interface Noeud {
  nom: string;
  op: string;
  entrees: string[];
  blockSize?: number;
  valeur?: Tenseur;
}

function graphe(b: Uint8Array): Noeud[] {
  const noeuds: Noeud[] = [];
  for (const c of champs(b)) {
    if (c.f !== 1) continue;
    const n: Noeud = { nom: '', op: '', entrees: [] };
    for (const d of champs(c.v as Uint8Array)) {
      if (d.f === 1) n.nom = texte(d.v);
      else if (d.f === 2) n.op = texte(d.v);
      else if (d.f === 3) n.entrees.push(texte(d.v));
      else if (d.f === 5) {
        const kv = champs(d.v as Uint8Array);
        const cle = texte(kv.find((x) => x.f === 1)!.v);
        const val = kv.find((x) => x.f === 2)?.v as Uint8Array | undefined;
        if (!val) continue;
        for (const a of champs(val)) {
          if (cle === 'value' && a.f === 8) n.valeur = tenseur(a.v as Uint8Array);
          if (cle === 'block_size' && a.f === 3) n.blockSize = a.v as number;
        }
      }
    }
    noeuds.push(n);
  }
  return noeuds;
}

// ---- Calcul (NHWC, une image) ----

interface Carte {
  h: number;
  w: number;
  c: number;
  d: Float32Array;
}

/** Convolution « SAME », pas 1, poids HWIO. */
function conv(x: Carte, f: Tenseur): Carte {
  const [kh, kw, ci, co] = f.shape;
  if (ci !== x.c) throw new Error(`conv : ${ci} canaux attendus, ${x.c} reçus`);
  const { h, w } = x, out = new Float32Array(h * w * co), W = f.data, X = x.d;
  const ph = (kh - 1) >> 1, pw = (kw - 1) >> 1;
  const acc = new Float32Array(co);
  for (let y = 0; y < h; y++)
    for (let xx = 0; xx < w; xx++) {
      acc.fill(0);
      for (let dy = 0; dy < kh; dy++) {
        const sy = y + dy - ph;
        if (sy < 0 || sy >= h) continue;
        for (let dx = 0; dx < kw; dx++) {
          const sx = xx + dx - pw;
          if (sx < 0 || sx >= w) continue;
          const xi = (sy * w + sx) * ci, wi0 = (dy * kw + dx) * ci * co;
          for (let i = 0; i < ci; i++) {
            const v = X[xi + i];
            if (v === 0) continue;
            const wi = wi0 + i * co;
            for (let o = 0; o < co; o++) acc[o] += v * W[wi + o];
          }
        }
      }
      out.set(acc, (y * w + xx) * co);
    }
  return { h, w, c: co, d: out };
}

function depthToSpace(x: Carte, r: number): Carte {
  const C = x.c / (r * r), H = x.h * r, W = x.w * r, out = new Float32Array(H * W * C);
  for (let y = 0; y < x.h; y++)
    for (let xx = 0; xx < x.w; xx++)
      for (let dy = 0; dy < r; dy++)
        for (let dx = 0; dx < r; dx++)
          for (let c = 0; c < C; c++) out[((y * r + dy) * W + xx * r + dx) * C + c] = x.d[(y * x.w + xx) * x.c + (dy * r + dx) * C + c];
  return { h: H, w: W, c: C, d: out };
}

/** Exécute le graphe sur la luminance Y (0..1) : suit les opérations du .pb dans l'ordre (graphe linéaire). */
function executer(noeuds: Noeud[], y: Float32Array, w: number, h: number): Carte {
  const consts = new Map(noeuds.filter((n) => n.op === 'Const' && n.valeur).map((n) => [n.nom, n.valeur!]));
  const vals = new Map<string, Carte | Tenseur>();
  const lire = (nom: string) => {
    const k = nom.split(':')[0];
    return (vals.get(k) ?? consts.get(k)) as Carte | Tenseur | undefined;
  };
  const estCarte = (t: Carte | Tenseur | undefined): t is Carte => !!t && 'h' in t;
  // Élément par élément, avec diffusion d'un vecteur par canal ou d'un scalaire.
  const binaire = (a: Carte | Tenseur, b: Carte | Tenseur, op: (p: number, q: number) => number): Carte => {
    const [m, s] = estCarte(a) ? [a, b] : [b as Carte, a];
    const out = new Float32Array(m.d.length);
    if (estCarte(s)) for (let i = 0; i < out.length; i++) out[i] = estCarte(a) ? op(m.d[i], s.d[i]) : op(s.d[i], m.d[i]);
    else {
      const v = (s as Tenseur).data, n = v.length;
      for (let i = 0; i < out.length; i++) out[i] = estCarte(a) ? op(m.d[i], v[n === 1 ? 0 : i % n]) : op(v[n === 1 ? 0 : i % n], m.d[i]);
    }
    return { h: m.h, w: m.w, c: m.c, d: out };
  };
  const unaire = (a: Carte, f: (v: number) => number): Carte => ({ ...a, d: a.d.map(f) });
  let dernier: Carte | null = null;
  for (const n of noeuds) {
    let r: Carte | null = null;
    switch (n.op) {
      case 'Placeholder':
        r = { h, w, c: 1, d: y };
        break;
      case 'Conv2D':
        r = conv(lire(n.entrees[0]) as Carte, lire(n.entrees[1]) as Tenseur);
        break;
      case 'Add':
      case 'AddV2':
      case 'BiasAdd':
        r = binaire(lire(n.entrees[0])!, lire(n.entrees[1])!, (p, q) => p + q);
        break;
      case 'Sub':
        r = binaire(lire(n.entrees[0])!, lire(n.entrees[1])!, (p, q) => p - q);
        break;
      case 'Mul':
        r = binaire(lire(n.entrees[0])!, lire(n.entrees[1])!, (p, q) => p * q);
        break;
      case 'Abs':
        r = unaire(lire(n.entrees[0]) as Carte, Math.abs);
        break;
      case 'Relu':
        r = unaire(lire(n.entrees[0]) as Carte, (v) => (v > 0 ? v : 0));
        break;
      case 'Tanh':
        r = unaire(lire(n.entrees[0]) as Carte, Math.tanh);
        break;
      case 'DepthToSpace':
        r = depthToSpace(lire(n.entrees[0]) as Carte, n.blockSize ?? 2);
        break;
      case 'Identity':
        if (estCarte(lire(n.entrees[0]))) r = lire(n.entrees[0]) as Carte;
        break;
      case 'Const':
      case 'Transpose': // NHWC → NCHW pour OpenCV : sans effet sur une image à un canal
        break;
      default:
        throw new Error(`super-résolution : opération ${n.op} non gérée`);
    }
    if (r) {
      vals.set(n.nom, r);
      dernier = r;
    }
  }
  if (!dernier) throw new Error('super-résolution : graphe vide');
  return dernier;
}

// ---- Modèles ----

const DOSSIERS = [join(__dirname, '..', '..', '..', 'models', 'superres'), join(process.cwd(), 'models', 'superres'), join(process.cwd(), 'backend', 'models', 'superres')];
const cache = new Map<string, Noeud[]>();

function modele(nom: ModeleSR, r: 2 | 3 | 4): Noeud[] {
  const fichier = `${nom === 'fsrcnn' ? 'FSRCNN' : 'ESPCN'}_x${r}.pb`;
  if (!cache.has(fichier)) {
    const dir = DOSSIERS.find((d) => existsSync(join(d, fichier)));
    if (!dir) throw new Error(`super-résolution : modèle ${fichier} introuvable`);
    cache.set(fichier, graphe(new Uint8Array(readFileSync(join(dir, fichier)))));
  }
  return cache.get(fichier)!;
}

/** Luminance Y (0..1) agrandie d'un facteur entier r par un réseau. */
export function agrandirLuminance(nom: ModeleSR, y: Float32Array, w: number, h: number, r: 2 | 3 | 4): Float32Array {
  const out = executer(modele(nom, r), y, w, h);
  if (out.w !== w * r || out.h !== h * r || out.c !== 1) throw new Error(`super-résolution : sortie ${out.w}×${out.h}×${out.c} inattendue`);
  return out.d;
}

/**
 * Agrandit une image RGB (raw, 3 canaux) d'un facteur entier r (2, 3 ou 4) : luminance par le réseau (ou la moyenne
 * des deux), chrominance en bicubique. Renvoie le RGB agrandi.
 */
export async function superResolution(rgb: Uint8Array, w: number, h: number, r: 2 | 3 | 4, moteur: MoteurSR = 'moyenne'): Promise<Uint8Array> {
  const n = w * h, Y = new Float32Array(n), Cr = new Uint8Array(n), Cb = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const R = rgb[3 * i], G = rgb[3 * i + 1], B = rgb[3 * i + 2];
    const yy = 0.299 * R + 0.587 * G + 0.114 * B;
    Y[i] = yy / 255;
    Cr[i] = Math.max(0, Math.min(255, Math.round((R - yy) * 0.713 + 128)));
    Cb[i] = Math.max(0, Math.min(255, Math.round((B - yy) * 0.564 + 128)));
  }
  const modeles: ModeleSR[] = moteur === 'moyenne' ? ['fsrcnn', 'espcn'] : [moteur];
  const sorties = modeles.map((m) => agrandirLuminance(m, Y, w, h, r));
  const W = w * r, H = h * r, N = W * H;
  const grand = async (c: Uint8Array) => new Uint8Array(await sharp(Buffer.from(c), { raw: { width: w, height: h, channels: 1 } }).resize(W, H, { kernel: 'cubic', fit: 'fill' }).toColourspace('b-w').raw().toBuffer());
  const [cr, cb] = await Promise.all([grand(Cr), grand(Cb)]);
  const out = new Uint8Array(N * 3);
  for (let i = 0; i < N; i++) {
    let s = 0;
    for (const o of sorties) s += o[i];
    const yy = Math.max(0, Math.min(1, s / sorties.length)) * 255;
    const crv = cr[i] - 128, cbv = cb[i] - 128;
    out[3 * i] = Math.max(0, Math.min(255, Math.round(yy + 1.403 * crv)));
    out[3 * i + 1] = Math.max(0, Math.min(255, Math.round(yy - 0.714 * crv - 0.344 * cbv)));
    out[3 * i + 2] = Math.max(0, Math.min(255, Math.round(yy + 1.773 * cbv)));
  }
  return out;
}
