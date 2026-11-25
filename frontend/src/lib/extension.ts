import JSZip from 'jszip';

/** Extension « AP Catalogues » : détection, recherche d'une référence, résultats relevés. */

export const EXTENSION_FILES = ['manifest.json', 'background.js', 'hook.js', 'extract.js', 'catalog.js', 'bridge.js'];

export interface ExtensionResult {
  reference: string;
  dimensions: { keyLengthMm?: number; bladeLengthMm?: number; bladeWidthMm?: number; depthStepMm?: number };
  url?: string;
  method: 'extension' | 'ocr';
}

type FromExt = { ap: 'from-ext'; type: 'pong'; version: string } | ({ ap: 'from-ext'; type: 'result' } & ExtensionResult) | { ap: 'from-ext'; type: 'progress'; text: string } | { ap: 'from-ext'; type: 'ack'; ok: boolean };

const CONSENT_KEY = 'ap-extension-consent';

export const hasConsent = () => {
  try {
    return localStorage.getItem(CONSENT_KEY) === '1';
  } catch {
    return false;
  }
};
export const setConsent = (v: boolean) => {
  try {
    if (v) localStorage.setItem(CONSENT_KEY, '1');
    else localStorage.removeItem(CONSENT_KEY);
  } catch {
    /* stockage indisponible : consentement redemandé */
  }
};

/** Messages de l'extension (pont injecté dans la page). Renvoie la fonction de désabonnement. */
export function onExtension(handler: (m: FromExt) => void): () => void {
  const fn = (e: MessageEvent) => {
    if (e.source === window && e.data?.ap === 'from-ext') handler(e.data as FromExt);
  };
  window.addEventListener('message', fn);
  return () => window.removeEventListener('message', fn);
}

const toExt = (m: Record<string, unknown>) => window.postMessage({ ap: 'to-ext', ...m }, location.origin);

/** Extension installée ? (version, ou null après le délai). */
export function pingExtension(timeoutMs = 600): Promise<string | null> {
  return new Promise((resolve) => {
    const off = onExtension((m) => {
      if (m.type === 'pong') {
        off();
        clearTimeout(t);
        resolve(m.version);
      }
    });
    const t = setTimeout(() => {
      off();
      resolve(null);
    }, timeoutMs);
    toExt({ type: 'ping' });
  });
}

/** Lance la recherche : l'extension ouvre la 1re page et relève les cotes des fiches consultées. */
export const startLookup = (reference: string, brand: string | undefined, urls: string[], token: string) => toExt({ type: 'lookup', reference, brand, urls, token });
export const cancelLookup = () => toExt({ type: 'cancel' });

/** Archive .zip de l'extension (fichiers servis par l'app), à décompresser puis charger dans Chrome / Edge. */
export async function extensionZip(): Promise<Blob> {
  const zip = new JSZip();
  const dir = zip.folder('analyse-photo-catalogues')!;
  for (const f of EXTENSION_FILES) {
    const res = await fetch(`/extension/${f}`);
    if (!res.ok) throw new Error(`Fichier de l'extension introuvable : ${f}`);
    dir.file(f, await res.text());
  }
  return zip.generateAsync({ type: 'blob' });
}
