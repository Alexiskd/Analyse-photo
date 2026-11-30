/// <reference lib="webworker" />
/**
 * Détourage de la clé dans le navigateur (Web Worker, sans serveur ni modèle à télécharger) : même pipeline que le
 * serveur (gomme de fond locale, TypeScript pur partagé avec le backend).
 */
import { detourerLocal } from '../../../backend/src/analysis/detourage/pipeline';

interface Demande {
  rgba: ArrayBuffer;
  width: number;
  height: number;
}

self.onmessage = (e: MessageEvent<Demande>) => {
  const { rgba, width, height } = e.data;
  try {
    const src = new Uint8Array(rgba);
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; j < rgb.length; i += 4, j += 3) {
      rgb[j] = src[i];
      rgb[j + 1] = src[i + 1];
      rgb[j + 2] = src[i + 2];
    }
    const d = detourerLocal(rgb, width, height);
    const info = {
      ms: d.ms,
      ombre: { retireePx: d.shadow.removedPx, cotes: d.shadow.sides.length },
      complement: d.complement,
      fondUni: d.flood,
      tailleTravail: [d.work.width, d.work.height],
    };
    (self as unknown as Worker).postMessage({ ok: true, alpha: d.alpha.buffer, info }, [d.alpha.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, erreur: err instanceof Error ? err.message : String(err) });
  }
};
