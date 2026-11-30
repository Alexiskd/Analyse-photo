/**
 * Cotes d'une ébauche de clé à partir de sa référence, par ordre :
 * 1) contributions (extension navigateur de l'utilisateur, addon mitmproxy, OCR d'écran) ;
 * 2) catalogues d'ébauches (Silca en tête) : recherche restreinte « site: » puis fiches produit ;
 * 3) recherche ouverte.
 * Sur chaque page : DOM (tableaux, libellés) et JSON embarqué (JSON-LD, __NEXT_DATA__, état initial) —
 * les mêmes données que les API internes du site, sans les appeler.
 * Pages publiques uniquement : robots.txt respecté, aucune connexion ni contournement d'accès.
 */
import { horsLigne } from '../../hors-ligne';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { rankSources } from './catalog-sources';

export interface CatalogDimensions {
  /** Longueur totale de la clé (tête → pointe). */
  keyLengthMm?: number;
  /** Longueur de lame (épaulement → pointe). */
  bladeLengthMm?: number;
  /** Largeur (hauteur) de lame. */
  bladeWidthMm?: number;
  /** Pas de profondeur entre deux niveaux de taille (code de taille). */
  depthStepMm?: number;
}

export interface CatalogResult {
  reference: string;
  dimensions: CatalogDimensions;
  method: 'dom' | 'api' | 'json' | 'extension' | 'proxy' | 'ocr' | null;
  sources: Array<{ url: string; title?: string }>;
  message: string;
}

const UA = 'MaisonBouvetAnalysePhoto/3.2 (+https://analyse-photo.onrender.com)';
const cache = new Map<string, { at: number; value: CatalogResult }>();
const DAY = 24 * 3600 * 1000;

// ---------------------------------------------------------------------------
// Lecture du DOM (sans dépendance) : texte structuré en lignes, cellules séparées par « \t ».

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', deg: '°' };

export function htmlToLines(html: string): string[] {
  const text = html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(td|th|dt)>/gi, '\t')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/dd|\/table|\/ul|\/ol|\/section|\/article)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
      if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return ENTITIES[e.toLowerCase()] ?? m;
    });
  return text
    .split('\n')
    .map((l) => l.split('\t').map((c) => c.replace(/\s+/g, ' ').trim()).filter((c, i, a) => c || i < a.length - 1).join('\t').replace(/\t+$/, ''))
    .filter((l) => l.replace(/\t/g, '').trim());
}

const NUM = /(\d{1,3}(?:[.,]\d{1,3})?)\s*mm\b/i;
const LABELS: Array<[keyof CatalogDimensions, RegExp]> = [
  ['bladeLengthMm', /\b(blade length|longueur (?:de )?(?:la )?lame|longitud (?:de )?(?:la )?hoja|lunghezza (?:della )?lama)\b/i],
  ['bladeWidthMm', /\b(blade (?:width|height)|largeur (?:de )?(?:la )?lame|hauteur (?:de )?(?:la )?lame|anchura (?:de )?(?:la )?hoja|altezza (?:della )?lama)\b/i],
  ['depthStepMm', /\b(depth (?:increment|step)|incr[ée]ment (?:de )?profondeur|pas (?:de )?profondeur|incremento (?:de )?profundidad|incremento (?:di )?profondit[àa])\b/i],
  ['keyLengthMm', /\b(key length|overall length|total length|longueur totale|longueur (?:de )?(?:la )?cl[ée]|longitud total|lunghezza totale)\b/i],
];

const toNum = (s: string) => Number(s.replace(',', '.'));
const plausible = (k: keyof CatalogDimensions, v: number) =>
  Number.isFinite(v) &&
  (k === 'depthStepMm' ? v >= 0.1 && v <= 1.5 : k === 'bladeWidthMm' ? v >= 3 && v <= 20 : k === 'bladeLengthMm' ? v >= 10 && v <= 80 : v >= 30 && v <= 120);

/** Extrait les cotes d'une page : tableaux (en-tête → colonne) puis paires « libellé valeur ». */
export function parseDimensions(lines: string[]): CatalogDimensions {
  const out: CatalogDimensions = {};
  const set = (k: keyof CatalogDimensions, v: number) => {
    if (out[k] === undefined && plausible(k, v)) out[k] = v;
  };
  // 1) Libellé et valeur sur la même ligne (« Blade Length in mm 21.5 », « Longueur de lame : 27 mm »).
  for (const line of lines) {
    const flat = line.replace(/\t/g, ' ');
    for (const [k, re] of LABELS) {
      const m = flat.match(re);
      if (!m) continue;
      const rest = flat.slice((m.index ?? 0) + m[0].length);
      const inMm = rest.match(/^\s*(?:\(?mm\)?|in mm)?\s*[:=]?\s*(\d{1,3}(?:[.,]\d{1,3})?)(?!\s*\d)/i);
      const withUnit = rest.match(NUM);
      // Valeur immédiatement après le libellé (pas un autre libellé entre les deux).
      if (inMm && !LABELS.some(([, r]) => r.test(rest.slice(0, rest.indexOf(inMm[1]))))) set(k, toNum(inMm[1]));
      else if (withUnit && !LABELS.some(([, r]) => r.test(rest.slice(0, withUnit.index)))) set(k, toNum(withUnit[1]));
    }
  }
  // 2) Tableaux : ligne d'en-têtes (cellules) suivie de lignes de valeurs, même colonne.
  for (let i = 0; i + 1 < lines.length; i++) {
    const head = lines[i].split('\t');
    if (head.length < 2) continue;
    const cols = head.map((h) => LABELS.find(([, re]) => re.test(h))?.[0]);
    if (!cols.some(Boolean)) continue;
    for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
      const cells = lines[j].split('\t');
      if (cells.length !== head.length) continue;
      cells.forEach((c, k) => {
        const key = cols[k];
        const m = c.match(/^(\d{1,3}(?:[.,]\d{1,3})?)\s*(mm)?$/i);
        if (key && m) set(key, toNum(m[1]));
      });
    }
  }
  // 3) En-têtes séparés par des espaces (« Uses Blade Length Blade Width » / « Window locks 21.5 mm 8.8 mm »).
  for (let i = 0; i + 1 < lines.length; i++) {
    const head = lines[i].replace(/\t/g, ' ');
    const order = LABELS.map(([k, re]) => ({ k, at: head.search(re) })).filter((o) => o.at >= 0).sort((a, b) => a.at - b.at);
    if (order.length < 2 || NUM.test(head)) continue;
    const values = [...lines[i + 1].replace(/\t/g, ' ').matchAll(/(\d{1,3}(?:[.,]\d{1,3})?)\s*mm\b/gi)].map((m) => toNum(m[1]));
    if (values.length === order.length) order.forEach((o, idx) => set(o.k, values[idx]));
  }
  return out;
}

// ---------------------------------------------------------------------------
// JSON (réponses d'API interceptées, JSON-LD, __NEXT_DATA__) : clés reconnues à n'importe quelle profondeur.

const JSON_KEYS: Array<[keyof CatalogDimensions, RegExp]> = [
  ['bladeLengthMm', /^(blade_?length|bladelen|lunghezza_?lama|longueur_?lame|longitud_?hoja)(_?mm)?$/i],
  ['bladeWidthMm', /^(blade_?(width|height)|larghezza_?lama|altezza_?lama|largeur_?lame|hauteur_?lame|anchura_?hoja)(_?mm)?$/i],
  ['depthStepMm', /^(depth_?(step|increment)|incremento_?profondita|pas_?profondeur)(_?mm)?$/i],
  ['keyLengthMm', /^(key_?length|overall_?length|total_?length|lunghezza_?totale|longueur_?totale)(_?mm)?$/i],
];

const numOf = (v: unknown): number | null => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const m = v.match(/^\s*(\d{1,3}(?:[.,]\d{1,3})?)\s*(mm)?\s*$/i);
    return m ? toNum(m[1]) : null;
  }
  if (v && typeof v === 'object' && 'value' in v) return numOf((v as { value: unknown }).value);
  return null;
};

/** Parcourt un objet JSON : clés de cotes, et paires { name/label, value } (schema.org additionalProperty). */
export function parseJsonDimensions(root: unknown, maxNodes = 20000): CatalogDimensions {
  const out: CatalogDimensions = {};
  const set = (k: keyof CatalogDimensions, v: number | null) => {
    if (v !== null && out[k] === undefined && plausible(k, v)) out[k] = v;
  };
  const stack: unknown[] = [root];
  let n = 0;
  while (stack.length && n++ < maxNodes) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      stack.push(...node);
      continue;
    }
    const o = node as Record<string, unknown>;
    // { name: "Blade Length", value: "21.5 mm" } / { label, valeur }
    const label = o.name ?? o.label ?? o.libelle ?? o.key ?? o.propertyID;
    const value = o.value ?? o.valeur ?? o.val;
    if (typeof label === 'string' && value !== undefined) {
      const hit = LABELS.find(([, re]) => re.test(label));
      if (hit) set(hit[0], numOf(value));
    }
    for (const [k, v] of Object.entries(o)) {
      const norm = k.replace(/[\s-]/g, '_');
      const hit = JSON_KEYS.find(([, re]) => re.test(norm));
      if (hit) set(hit[0], numOf(v));
      if (v && typeof v === 'object') stack.push(v);
    }
  }
  return out;
}

/** Blocs JSON embarqués dans une page (JSON-LD, __NEXT_DATA__, __NUXT__, état initial). */
export function embeddedJson(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["'](?:application\/(?:ld\+)?json)["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      out.push(JSON.parse(m[1].trim()));
    } catch {
      /* bloc non JSON */
    }
  }
  for (const m of html.matchAll(/(?:__INITIAL_STATE__|__PRELOADED_STATE__|__APOLLO_STATE__)\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/g)) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {
      /* objet JavaScript non JSON */
    }
  }
  return out;
}

/** Cotes d'une page : DOM d'abord, complété par le JSON embarqué. */
export function parsePage(html: string): { dims: CatalogDimensions; fromJson: boolean } {
  const dims = parseDimensions(htmlToLines(html));
  let fromJson = false;
  for (const j of embeddedJson(html)) {
    const found = parseJsonDimensions(j);
    for (const k of Object.keys(found) as Array<keyof CatalogDimensions>) {
      if (dims[k] === undefined) {
        dims[k] = found[k];
        fromJson = true;
      }
    }
  }
  return { dims, fromJson };
}

// ---------------------------------------------------------------------------
// Contributions : cotes relevées par l'extension (DOM / API interceptée / OCR d'écran) ou l'addon mitmproxy.

export interface Contribution {
  reference: string;
  brand?: string;
  dimensions: CatalogDimensions;
  url?: string;
  method: 'extension' | 'proxy' | 'ocr';
  at: number;
}

const CONTRIB_FILE = process.env.CATALOG_CONTRIB_FILE ?? join(process.cwd(), 'data', 'catalog-contributions.json');
let contributions: Map<string, Contribution> | null = null;
const refKey = (r: string) => r.replace(/[\s.-]/g, '').toLowerCase();

function contribStore(): Map<string, Contribution> {
  if (contributions) return contributions;
  contributions = new Map();
  try {
    if (existsSync(CONTRIB_FILE)) for (const c of JSON.parse(readFileSync(CONTRIB_FILE, 'utf8')) as Contribution[]) contributions.set(refKey(c.reference), c);
  } catch {
    /* fichier illisible : on repart de zéro */
  }
  return contributions;
}

/** Nettoie les cotes reçues (valeurs plausibles uniquement). */
export function sanitizeDimensions(d: unknown): CatalogDimensions {
  const out: CatalogDimensions = {};
  if (!d || typeof d !== 'object') return out;
  for (const [k] of LABELS) {
    const v = numOf((d as Record<string, unknown>)[k]);
    if (v !== null && plausible(k, v)) out[k] = v;
  }
  return out;
}

/** Enregistre une contribution (fusionnée avec l'existante) ; renvoie les cotes retenues. */
export function addContribution(c: Omit<Contribution, 'at'>): Contribution {
  const store = contribStore();
  const key = refKey(c.reference);
  const prev = store.get(key);
  const merged: Contribution = { ...c, dimensions: { ...prev?.dimensions, ...c.dimensions }, at: Date.now() };
  store.set(key, merged);
  cache.delete(`|${c.reference}`.toLowerCase());
  if (c.brand) cache.delete(`${c.brand}|${c.reference}`.toLowerCase());
  try {
    mkdirSync(dirname(CONTRIB_FILE), { recursive: true });
    writeFileSync(CONTRIB_FILE, JSON.stringify([...store.values()], null, 1));
  } catch {
    /* disque en lecture seule (Render) : contributions gardées en mémoire */
  }
  return merged;
}

export const getContribution = (reference: string) => contribStore().get(refKey(reference));

// ---------------------------------------------------------------------------
// Récupération des pages (robots.txt respecté, délai court, taille limitée).

const robotsCache = new Map<string, string[]>();

async function allowedByRobots(url: URL): Promise<boolean> {
  let rules = robotsCache.get(url.origin);
  if (!rules) {
    rules = [];
    try {
      const res = await fetch(`${url.origin}/robots.txt`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        let applies = false;
        for (const raw of (await res.text()).split('\n')) {
          const line = raw.split('#')[0].trim();
          const [field, ...rest] = line.split(':');
          const value = rest.join(':').trim();
          if (/^user-agent$/i.test(field)) applies = value === '*' || UA.toLowerCase().includes(value.toLowerCase());
          else if (applies && /^disallow$/i.test(field) && value) rules.push(value);
        }
      }
    } catch {
      /* robots.txt injoignable : on reste prudent mais on continue */
    }
    robotsCache.set(url.origin, rules);
  }
  return !rules.some((r) => url.pathname.startsWith(r.replace(/\*.*$/, '')));
}

async function fetchHtml(url: string): Promise<string | null> {
  // Version hors ligne : aucune recherche sur internet.
  if (horsLigne()) return null;
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol) || !(await allowedByRobots(u))) return null;
  try {
    const res = await fetch(u, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(8000), redirect: 'follow' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null;
    const html = await res.text();
    return html.slice(0, 2_000_000);
  } catch {
    return null;
  }
}

/** Liens de résultats du moteur DuckDuckGo (version HTML). */
export function parseSearchResults(html: string): Array<{ url: string; title: string }> {
  const out: Array<{ url: string; title: string }> = [];
  for (const m of html.matchAll(/<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    let href = m[1].replace(/&amp;/g, '&');
    const uddg = href.match(/[?&]uddg=([^&]+)/);
    if (uddg) href = decodeURIComponent(uddg[1]);
    if (href.startsWith('//')) href = 'https:' + href;
    if (!/^https?:\/\//.test(href)) continue;
    out.push({ url: href, title: m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() });
  }
  return out;
}

const DELAY_MS = 400;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Cherche, lit les fiches et fusionne les cotes trouvées (la page doit citer la référence). */
async function harvest(query: string, reference: string, dims: CatalogDimensions, sources: CatalogResult['sources'], maxPages: number): Promise<{ json: boolean }> {
  const search = await fetchHtml(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
  if (!search) return { json: false };
  const ref = reference.replace(/[\s-]/g, '').toLowerCase();
  let json = false;
  for (const r of parseSearchResults(search).slice(0, maxPages)) {
    if (dims.bladeLengthMm && dims.bladeWidthMm && dims.keyLengthMm && dims.depthStepMm) break;
    await sleep(DELAY_MS); // politesse envers les sites interrogés
    const html = await fetchHtml(r.url);
    if (!html) continue;
    // La page doit citer la référence (sinon les cotes sont celles d'une autre ébauche).
    if (!html.replace(/[\s-]/g, '').toLowerCase().includes(ref)) continue;
    const { dims: found, fromJson } = parsePage(html);
    let used = false;
    for (const k of Object.keys(found) as Array<keyof CatalogDimensions>) {
      if (dims[k] === undefined) {
        dims[k] = found[k];
        used = true;
      }
    }
    if (used) {
      sources.push(r);
      json ||= fromJson;
    }
  }
  return { json };
}

async function lookupDom(reference: string, brand?: string): Promise<CatalogResult | null> {
  const dims: CatalogDimensions = {};
  const sources: CatalogResult['sources'] = [];
  let json = false;
  // 1) Catalogues d'ébauches (les 3 plus pertinents pour cette référence / marque), recherche restreinte.
  for (const src of rankSources(reference, brand).slice(0, 3)) {
    if (dims.bladeLengthMm && dims.bladeWidthMm && dims.depthStepMm) break;
    const site = src.domains.map((d) => `site:${d}`).join(' OR ');
    json = (await harvest(`${site} ${reference}`, reference, dims, sources, 3)).json || json;
  }
  // 2) Recherche ouverte (distributeurs, fiches tierces).
  if (!dims.bladeLengthMm || !dims.bladeWidthMm) {
    json = (await harvest(`${brand ?? ''} ${reference} key blank blade length mm`.trim(), reference, dims, sources, 6)).json || json;
  }
  if (!Object.keys(dims).length) return null;
  return { reference, dimensions: dims, method: json ? 'json' : 'dom', sources, message: `Cotes trouvées sur ${sources.length} page(s) publique(s).` };
}

/** Cotes de l'ébauche : DOM de pages publiques. Résultats gardés 24 h. */
export async function lookupBlank(reference: string, brand?: string): Promise<CatalogResult> {
  const key = `${brand ?? ''}|${reference}`.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.value;
  const contrib = getContribution(reference);
  let value: CatalogResult | null = null;
  // Contribution complète (lame + largeur) : pas de recherche ; sinon complétée par le web.
  if (contrib && contrib.dimensions.bladeLengthMm && contrib.dimensions.bladeWidthMm) {
    value = {
      reference,
      dimensions: contrib.dimensions,
      method: contrib.method,
      sources: contrib.url ? [{ url: contrib.url }] : [],
      message: `Cotes relevées (${contrib.method === 'ocr' ? 'OCR d’écran' : contrib.method === 'proxy' ? 'proxy' : 'extension navigateur'}).`,
    };
  } else {
    value = await lookupDom(reference, brand);
    if (contrib) {
      const d = { ...value?.dimensions, ...contrib.dimensions };
      value = {
        reference,
        dimensions: d,
        method: value?.method ?? contrib.method,
        sources: [...(contrib.url ? [{ url: contrib.url }] : []), ...(value?.sources ?? [])],
        message: 'Cotes relevées complétées par les catalogues publics.',
      };
    }
  }
  value ??= { reference, dimensions: {}, method: null, sources: [], message: `Aucune cote publique trouvée pour « ${reference} ».` };
  cache.set(key, { at: Date.now(), value });
  return value;
}
