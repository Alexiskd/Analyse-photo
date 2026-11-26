/**
 * Catalogues d'ébauches de clés interrogés (pages publiques) : fabricants d'ébauches et grands distributeurs.
 * Chaque source : domaines (recherche restreinte « site: », hôtes autorisés de l'extension et de l'addon
 * mitmproxy) et motifs de référence pour reconnaître sa nomenclature.
 */

export interface CatalogSource {
  id: string;
  name: string;
  /** Domaines du catalogue (sans « www. »). */
  domains: string[];
  /** Motifs de référence typiques (ex. Silca « LW4 », « CS14R ») : la source passe en tête si la référence colle. */
  refPattern?: RegExp;
  /** Marques gravées sur la clé qui désignent cette source (OCR). */
  brands?: RegExp;
}

export const CATALOG_SOURCES: CatalogSource[] = [
  { id: 'silca', name: 'Silca', domains: ['silca.biz'], refPattern: /^[A-Z]{1,4}\d{1,4}[A-Z]{0,3}\d?$/i, brands: /\bsilca\b/i },
  { id: 'jma', name: 'JMA', domains: ['jma.es'], refPattern: /^[A-Z]{2,5}-?\d{1,3}[A-Z]?(\.[A-Z])?$/i, brands: /\bjma\b/i },
  { id: 'keyline', name: 'Keyline', domains: ['keyline.it'], brands: /\bkeyline\b/i },
  { id: 'errebi', name: 'Errebi', domains: ['errebi.it'], brands: /\berrebi\b/i },
  { id: 'ilco', name: 'Kaba Ilco', domains: ['kaba-ilco.com', 'dormakaba.com'], brands: /\b(ilco|kaba)\b/i },
  { id: 'cisa', name: 'CISA', domains: ['cisa.com'], brands: /\bcisa\b/i },
  { id: 'abus', name: 'ABUS', domains: ['abus.com'], brands: /\babus\b/i },
  { id: 'lsc', name: 'Lock Service Co (distributeur)', domains: ['lsc.com.au'] },
];

const bare = (h: string) => h.toLowerCase().replace(/^www\./, '');

/** Source dont un domaine couvre cet hôte (sous-domaines compris). */
export function sourceOfHost(host: string): CatalogSource | undefined {
  const h = bare(host);
  return CATALOG_SOURCES.find((s) => s.domains.some((d) => h === d || h.endsWith('.' + d)));
}

/** Sources triées pour une référence : marque lue d'abord, puis nomenclature reconnue, Silca en premier par défaut. */
export function rankSources(reference: string, brand?: string): CatalogSource[] {
  const score = (s: CatalogSource) =>
    (brand && s.brands?.test(brand) ? 4 : 0) + (s.refPattern?.test(reference.replace(/\s/g, '')) ? 2 : 0) + (s.id === 'silca' ? 1 : 0);
  return [...CATALOG_SOURCES].sort((a, b) => score(b) - score(a));
}

/** Page à ouvrir pour l'utilisateur (extension) : recherche restreinte au catalogue. */
export function searchPageUrl(source: CatalogSource, reference: string): string {
  return `https://duckduckgo.com/?q=${encodeURIComponent(`site:${source.domains[0]} ${reference}`)}`;
}
