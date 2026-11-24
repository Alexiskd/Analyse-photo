/**
 * Cotes d'une ébauche de clé à partir de sa référence : lecture du DOM de pages publiques
 * (moteur de recherche HTML puis fiches produit). Repli API Claude désactivé par défaut.
 * Pages publiques uniquement : robots.txt respecté, aucune connexion ni contournement d'accès.
 */
import { claudeMessages, hasClaudeKey } from './claude-client';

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
  method: 'dom' | 'api' | null;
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

async function lookupDom(reference: string, brand?: string): Promise<CatalogResult | null> {
  const query = `${brand ?? ''} ${reference} key blank blade length mm`.trim();
  const search = await fetchHtml(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
  if (!search) return null;
  const ref = reference.replace(/[\s-]/g, '').toLowerCase();
  const results = parseSearchResults(search).slice(0, 6);
  const dims: CatalogDimensions = {};
  const sources: CatalogResult['sources'] = [];
  for (const r of results) {
    if (dims.bladeLengthMm && dims.bladeWidthMm && dims.keyLengthMm) break;
    const html = await fetchHtml(r.url);
    if (!html) continue;
    const lines = htmlToLines(html);
    // La page doit citer la référence (sinon les cotes sont celles d'une autre ébauche).
    if (!lines.some((l) => l.replace(/[\s-]/g, '').toLowerCase().includes(ref))) continue;
    const found = parseDimensions(lines);
    let used = false;
    for (const k of Object.keys(found) as Array<keyof CatalogDimensions>) {
      if (dims[k] === undefined) {
        dims[k] = found[k];
        used = true;
      }
    }
    if (used) sources.push(r);
  }
  if (!Object.keys(dims).length) return null;
  return { reference, dimensions: dims, method: 'dom', sources, message: `Cotes trouvées sur ${sources.length} page(s) publique(s).` };
}

// ---------------------------------------------------------------------------
// Repli : API Claude avec recherche web, réponse structurée par un outil.

const REPORT_TOOL = {
  name: 'report_dimensions',
  description: "Rapporte les cotes officielles de l'ébauche de clé trouvées dans des sources fiables.",
  input_schema: {
    type: 'object',
    properties: {
      key_length_mm: { type: 'number', description: 'Longueur totale tête → pointe, si publiée' },
      blade_length_mm: { type: 'number', description: 'Longueur de lame (épaulement → pointe)' },
      blade_width_mm: { type: 'number', description: 'Largeur / hauteur de lame' },
      sources: { type: 'array', items: { type: 'object', properties: { url: { type: 'string' }, title: { type: 'string' } }, required: ['url'] } },
      note: { type: 'string' },
    },
    required: ['sources'],
  },
};

async function lookupApi(reference: string, brand?: string): Promise<CatalogResult | null> {
  if (!hasClaudeKey()) return null;
  const messages: Array<{ role: string; content: unknown }> = [
    {
      role: 'user',
      content:
        `Cherche les cotes publiées de l'ébauche de clé plate « ${reference} »${brand ? ` (marque ${brand})` : ''} ` +
        `(catalogues Silca, JMA, Errebi, Keyline, distributeurs) : longueur de lame, largeur de lame, longueur totale, en mm. ` +
        `N'invente aucune valeur : laisse vide ce qui n'est pas publié. Puis appelle report_dimensions avec les URL des sources.`,
    },
  ];
  for (let turn = 0; turn < 4; turn++) {
    const body = await claudeMessages({
      model: process.env.CLAUDE_MODEL ?? 'claude-opus-5-5',
      max_tokens: 2048,
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }, REPORT_TOOL],
      messages,
    });
    const call = body.content?.find((c: { type: string; name?: string }) => c.type === 'tool_use' && c.name === REPORT_TOOL.name);
    if (call) {
      const d = call.input as { key_length_mm?: number; blade_length_mm?: number; blade_width_mm?: number; sources?: Array<{ url: string; title?: string }>; note?: string };
      const dims: CatalogDimensions = {};
      if (d.key_length_mm && plausible('keyLengthMm', d.key_length_mm)) dims.keyLengthMm = d.key_length_mm;
      if (d.blade_length_mm && plausible('bladeLengthMm', d.blade_length_mm)) dims.bladeLengthMm = d.blade_length_mm;
      if (d.blade_width_mm && plausible('bladeWidthMm', d.blade_width_mm)) dims.bladeWidthMm = d.blade_width_mm;
      if (!Object.keys(dims).length) return null;
      return { reference, dimensions: dims, method: 'api', sources: (d.sources ?? []).slice(0, 5), message: d.note ?? 'Cotes trouvées par recherche web (API Claude).' };
    }
    if (body.stop_reason !== 'pause_turn') return null;
    // Recherche longue : on renvoie le tour tel quel pour que Claude continue.
    messages.push({ role: 'assistant', content: body.content });
  }
  return null;
}

/** Cotes de l'ébauche : DOM de pages publiques d'abord, API Claude ensuite. Résultats gardés 24 h. */
export async function lookupBlank(reference: string, brand?: string): Promise<CatalogResult> {
  const key = `${brand ?? ''}|${reference}`.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.value;
  let value = await lookupDom(reference, brand);
  // Repli API Claude seulement s'il est explicitement activé (CATALOG_USE_CLAUDE=1).
  if (process.env.CATALOG_USE_CLAUDE === '1' && !value?.dimensions.bladeLengthMm && !value?.dimensions.keyLengthMm) {
    const api = await lookupApi(reference, brand).catch(() => null);
    if (api) value = { ...api, dimensions: { ...value?.dimensions, ...api.dimensions }, sources: [...(value?.sources ?? []), ...api.sources] };
  }
  value ??= { reference, dimensions: {}, method: null, sources: [], message: `Aucune cote publique trouvée pour « ${reference} ».` };
  cache.set(key, { at: Date.now(), value });
  return value;
}
