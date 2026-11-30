/**
 * Détourage côté frontend : la clé est détourée dans le navigateur (Web Worker, même gomme de fond que le serveur),
 * puis envoyée avec sa transparence ; le serveur reprend ce masque tel quel (« fond fourni ») et enregistre les
 * infos du détourage dans cleservia.
 */
export interface DetourageNavigateur {
  /** Photo avec le fond transparent (WebP, PNG si le navigateur ne sait pas encoder le WebP). */
  blob: Blob;
  /** Infos enregistrées en base avec le scan (durées, ombre, complément, fond uni). */
  info: Record<string, unknown>;
}

export async function detourerDansNavigateur(bmp: ImageBitmap, width: number, height: number): Promise<DetourageNavigateur> {
  const t0 = performance.now();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, width, height);
  const img = ctx.getImageData(0, 0, width, height);
  const worker = new Worker(new URL('../workers/detourage.worker.ts', import.meta.url), { type: 'module' });
  const res = await new Promise<{ ok: boolean; alpha?: ArrayBuffer; info?: Record<string, unknown>; erreur?: string }>((resolve, reject) => {
    worker.onmessage = (e) => resolve(e.data);
    worker.onerror = (e) => reject(new Error(e.message || 'Détourage dans le navigateur impossible'));
    const copie = img.data.slice().buffer;
    worker.postMessage({ rgba: copie, width, height }, [copie]);
  }).finally(() => worker.terminate());
  if (!res.ok || !res.alpha) throw new Error(res.erreur ?? 'Détourage dans le navigateur impossible');
  const alpha = new Uint8Array(res.alpha);
  for (let i = 0, j = 3; i < alpha.length; i++, j += 4) img.data[j] = alpha[i];
  ctx.putImageData(img, 0, 0);
  const enc = (type: string, q?: number) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, q));
  let blob = await enc('image/webp', 0.92);
  if (!blob || blob.type !== 'image/webp') blob = await enc('image/png');
  if (!blob) throw new Error('Photo détourée impossible à encoder');
  const info: Record<string, unknown> = { ...(res.info ?? {}), dureeNavigateurMs: Math.round(performance.now() - t0), format: blob.type, largeur: width, hauteur: height };
  // Infos gardées courtes (la base n'en garde que l'essentiel).
  if (JSON.stringify(info).length > 15_000) {
    delete info.complement;
    delete info.fondUni;
  }
  return { blob, info };
}
