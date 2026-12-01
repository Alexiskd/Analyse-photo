/**
 * Agrandissement de la zone de la clé (super-résolution) : la photo est recadrée autour de la clé trouvée par le
 * détourage et le placement, puis cette zone seule est agrandie avant tous les autres outils.
 *
 * Moteurs, du meilleur au plus simple :
 *  1. Real-ESRGAN (réseau de super-résolution) hébergé sur Replicate, si REPLICATE_API_TOKEN et REALESRGAN_VERSION
 *     sont définis (version du modèle, par ex. celle de nightmareai/real-esrgan, copiée depuis sa page Replicate) ;
 *  2. Lanczos 3 + netteté légère (sharp), sans service extérieur : toujours disponible, en secours.
 * Le résultat de Real-ESRGAN est ramené exactement à la taille voulue (le modèle agrandit par un facteur entier).
 */
import sharp from 'sharp';

export type MoteurAgrandissement = 'real-esrgan' | 'lanczos' | 'aucun';

/** Cadre de la clé dans la photo (px), marge comprise. */
export interface Cadre {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Grand côté visé après agrandissement et facteur maximal. */
export const AGRANDI_COTE = Number(process.env.AGRANDI_COTE ?? 2400);
export const AGRANDI_MAX = 4;

/**
 * Cadre de la clé : rectangle englobant de sa composante (pixels de travail ramenés à la photo), avec une marge de
 * 10 % (au moins 16 px) de chaque côté, borné à la photo.
 */
export function cadreCle(labels: Int32Array, wW: number, hW: number, scale: number, id: number, width: number, height: number): Cadre | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < hW; y++)
    for (let x = 0; x < wW; x++)
      if (labels[y * wW + x] === id) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
  if (!Number.isFinite(x0)) return null;
  const s = scale > 0 ? scale : 1;
  const [ax, ay, bx, by] = [x0 / s, y0 / s, (x1 + 1) / s, (y1 + 1) / s];
  const m = Math.max(16, 0.1 * Math.max(bx - ax, by - ay));
  const x = Math.max(0, Math.floor(ax - m)), y = Math.max(0, Math.floor(ay - m));
  const w = Math.min(width, Math.ceil(bx + m)) - x, h = Math.min(height, Math.ceil(by + m)) - y;
  return w > 8 && h > 8 ? { x, y, w, h } : null;
}

/** Facteur d'agrandissement du cadre : grand côté amené à AGRANDI_COTE, entre 1 et 4 (pas d'agrandissement sous 1,15). */
export function facteurAgrandissement(w: number, h: number): number {
  const k = Math.min(AGRANDI_MAX, AGRANDI_COTE / Math.max(w, h));
  return k < 1.15 ? 1 : k;
}

/** Real-ESRGAN sur Replicate : PNG de la zone → image agrandie (Buffer encodé), ou null si indisponible / en échec. */
async function realEsrgan(png: Buffer, k: number): Promise<Buffer | null> {
  const token = process.env.REPLICATE_API_TOKEN, version = process.env.REALESRGAN_VERSION;
  if (!token || !version) return null;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'wait=55' };
  const fin = Date.now() + 90_000;
  try {
    let r = await fetch('https://api.replicate.com/v1/predictions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ version, input: { image: `data:image/png;base64,${png.toString('base64')}`, scale: Math.min(4, Math.max(2, Math.ceil(k))), face_enhance: false } }),
      signal: AbortSignal.timeout(70_000),
    });
    let p = (await r.json()) as { status?: string; output?: unknown; urls?: { get?: string }; error?: unknown };
    while (p.status && !['succeeded', 'failed', 'canceled'].includes(p.status) && p.urls?.get && Date.now() < fin) {
      await new Promise((res) => setTimeout(res, 1500));
      r = await fetch(p.urls.get, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
      p = (await r.json()) as typeof p;
    }
    const url = Array.isArray(p.output) ? p.output[0] : p.output;
    if (p.status !== 'succeeded' || typeof url !== 'string') {
      console.warn(`[agrandissement] Real-ESRGAN indisponible (${p.status ?? r.status}${p.error ? ` : ${String(p.error)}` : ''}), Lanczos utilisé.`);
      return null;
    }
    const img = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    return img.ok ? Buffer.from(await img.arrayBuffer()) : null;
  } catch (e) {
    console.warn(`[agrandissement] Real-ESRGAN en échec (${(e as Error).message}), Lanczos utilisé.`);
    return null;
  }
}

/**
 * Recadre la photo (et le masque) sur la clé puis agrandit la zone. Renvoie la photo et le masque (alpha) aux nouvelles
 * dimensions, le cadre, le facteur et le moteur utilisé.
 */
export async function cadrerEtAgrandir(
  rgb: Uint8Array,
  alpha: Uint8Array | undefined,
  width: number,
  height: number,
  cadre: Cadre,
): Promise<{ rgb: Uint8Array; alpha?: Uint8Array; width: number; height: number; facteur: number; moteur: MoteurAgrandissement }> {
  const k = facteurAgrandissement(cadre.w, cadre.h);
  const W = Math.max(1, Math.round(cadre.w * k)), H = Math.max(1, Math.round(cadre.h * k));
  const zone = (data: Uint8Array, channels: 1 | 3) =>
    sharp(Buffer.from(data.buffer, data.byteOffset, data.length), { raw: { width, height, channels } }).extract({ left: cadre.x, top: cadre.y, width: cadre.w, height: cadre.h });
  let moteur: MoteurAgrandissement = k > 1 ? 'lanczos' : 'aucun';
  let rgbOut: Buffer | null = null;
  if (k > 1) {
    const esr = await realEsrgan(await zone(rgb, 3).png({ compressionLevel: 3 }).toBuffer(), k);
    if (esr) {
      rgbOut = await sharp(esr).removeAlpha().resize(W, H, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer().catch(() => null);
      if (rgbOut && rgbOut.length === W * H * 3) moteur = 'real-esrgan';
      else rgbOut = null;
    }
  }
  if (!rgbOut) {
    let p = zone(rgb, 3);
    if (k > 1) p = p.resize(W, H, { fit: 'fill', kernel: 'lanczos3' }).sharpen({ sigma: 0.8 * k, m1: 0.5, m2: 1.5 });
    rgbOut = await p.raw().toBuffer();
  }
  let alphaOut: Buffer | undefined;
  if (alpha) {
    let p = zone(alpha, 1);
    if (k > 1) p = p.resize(W, H, { fit: 'fill', kernel: 'lanczos3' });
    alphaOut = await p.raw().toBuffer();
  }
  return {
    rgb: new Uint8Array(rgbOut.buffer, rgbOut.byteOffset, rgbOut.length),
    alpha: alphaOut ? new Uint8Array(alphaOut.buffer, alphaOut.byteOffset, alphaOut.length) : undefined,
    width: k > 1 ? W : cadre.w,
    height: k > 1 ? H : cadre.h,
    facteur: Math.round(k * 1000) / 1000,
    moteur,
  };
}
