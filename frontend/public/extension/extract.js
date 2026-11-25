// Extraction des cotes d'ébauche (mêmes règles que le serveur : libellés FR / EN / IT / ES, valeurs plausibles).
(() => {
  const LABELS = [
    ['bladeLengthMm', /\b(blade length|longueur (?:de )?(?:la )?lame|longitud (?:de )?(?:la )?hoja|lunghezza (?:della )?lama)\b/i],
    ['bladeWidthMm', /\b(blade (?:width|height)|largeur (?:de )?(?:la )?lame|hauteur (?:de )?(?:la )?lame|anchura (?:de )?(?:la )?hoja|altezza (?:della )?lama)\b/i],
    ['depthStepMm', /\b(depth (?:increment|step)|incr[ée]ment (?:de )?profondeur|pas (?:de )?profondeur|incremento (?:de )?profundidad|incremento (?:di )?profondit[àa])\b/i],
    ['keyLengthMm', /\b(key length|overall length|total length|longueur totale|longueur (?:de )?(?:la )?cl[ée]|longitud total|lunghezza totale)\b/i],
  ];
  const JSON_KEYS = [
    ['bladeLengthMm', /^(blade_?length|bladelen|lunghezza_?lama|longueur_?lame|longitud_?hoja)(_?mm)?$/i],
    ['bladeWidthMm', /^(blade_?(width|height)|larghezza_?lama|altezza_?lama|largeur_?lame|hauteur_?lame|anchura_?hoja)(_?mm)?$/i],
    ['depthStepMm', /^(depth_?(step|increment)|incremento_?profondita|pas_?profondeur)(_?mm)?$/i],
    ['keyLengthMm', /^(key_?length|overall_?length|total_?length|lunghezza_?totale|longueur_?totale)(_?mm)?$/i],
  ];
  const toNum = (s) => Number(String(s).replace(',', '.'));
  const plausible = (k, v) =>
    Number.isFinite(v) &&
    (k === 'depthStepMm' ? v >= 0.1 && v <= 1.5 : k === 'bladeWidthMm' ? v >= 3 && v <= 20 : k === 'bladeLengthMm' ? v >= 10 && v <= 80 : v >= 30 && v <= 120);
  const numOf = (v) => {
    if (typeof v === 'number') return v;
    if (typeof v === 'string') {
      const m = v.match(/^\s*(\d{1,3}(?:[.,]\d{1,3})?)\s*(mm)?\s*$/i);
      return m ? toNum(m[1]) : null;
    }
    if (v && typeof v === 'object' && 'value' in v) return numOf(v.value);
    return null;
  };

  function parseLines(lines) {
    const out = {};
    const set = (k, v) => { if (out[k] === undefined && plausible(k, v)) out[k] = v; };
    for (const line of lines) {
      const flat = line.replace(/\t/g, ' ');
      for (const [k, re] of LABELS) {
        const m = flat.match(re);
        if (!m) continue;
        const rest = flat.slice(m.index + m[0].length);
        const v = rest.match(/^\s*(?:\(?mm\)?|in mm)?\s*[:=]?\s*(\d{1,3}(?:[.,]\d{1,3})?)/i) || rest.match(/(\d{1,3}(?:[.,]\d{1,3})?)\s*mm\b/i);
        if (v) set(k, toNum(v[1]));
      }
    }
    // Tableaux : en-têtes (cellules séparées par des tabulations) puis lignes de valeurs.
    for (let i = 0; i + 1 < lines.length; i++) {
      const head = lines[i].split('\t');
      if (head.length < 2) continue;
      const cols = head.map((h) => (LABELS.find(([, re]) => re.test(h)) || [])[0]);
      if (!cols.some(Boolean)) continue;
      for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
        const cells = lines[j].split('\t');
        if (cells.length !== head.length) continue;
        cells.forEach((c, k) => {
          const m = c.trim().match(/^(\d{1,3}(?:[.,]\d{1,3})?)\s*(mm)?$/i);
          if (cols[k] && m) set(cols[k], toNum(m[1]));
        });
      }
    }
    return out;
  }

  function parseJson(root) {
    const out = {};
    const set = (k, v) => { if (v !== null && out[k] === undefined && plausible(k, v)) out[k] = v; };
    const stack = [root];
    let n = 0;
    while (stack.length && n++ < 20000) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) { stack.push(...node); continue; }
      const label = node.name ?? node.label ?? node.libelle ?? node.key ?? node.propertyID;
      const value = node.value ?? node.valeur ?? node.val;
      if (typeof label === 'string' && value !== undefined) {
        const hit = LABELS.find(([, re]) => re.test(label));
        if (hit) set(hit[0], numOf(value));
      }
      for (const [k, v] of Object.entries(node)) {
        const hit = JSON_KEYS.find(([, re]) => re.test(k.replace(/[\s-]/g, '_')));
        if (hit) set(hit[0], numOf(v));
        if (v && typeof v === 'object') stack.push(v);
      }
    }
    return out;
  }

  const mentions = (text, reference) => text.replace(/[\s.-]/g, '').toLowerCase().includes(reference.replace(/[\s.-]/g, '').toLowerCase());

  globalThis.APExtract = { parseLines, parseJson, mentions };
})();
