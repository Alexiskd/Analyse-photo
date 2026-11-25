// Onglet d'un catalogue : relève les cotes de la fiche affichée (DOM + réponses JSON des API internes)
// pour la référence demandée par Analyse Photo, puis les envoie à l'extension. Rien sans recherche en cours.
(() => {
  const X = globalThis.APExtract;
  let job = null;
  let dims = {};
  let sentKey = '';
  let jsonSeen = false;

  const merge = (found) => {
    let added = false;
    for (const [k, v] of Object.entries(found)) if (dims[k] === undefined) { dims[k] = v; added = true; }
    return added;
  };

  const send = (method) => {
    if (!job || !Object.keys(dims).length) return;
    const key = JSON.stringify(dims);
    if (key === sentKey) return;
    sentKey = key;
    chrome.runtime.sendMessage({ type: 'found', jobId: job.id, reference: job.reference, dimensions: dims, url: location.href, method });
    badge(`Cotes relevées pour ${job.reference} : ${Object.entries(dims).map(([k, v]) => `${k.replace('Mm', '')} ${v} mm`).join(' · ')}`);
  };

  const scanDom = () => {
    if (!job || !document.body) return;
    const text = document.body.innerText || '';
    if (!X.mentions(text, job.reference)) return;
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (merge(X.parseLines(lines))) send('extension');
  };

  // Réponses JSON relayées par hook.js (même onglet, même origine).
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || !e.data.__apHook || !job) return;
    const body = e.data.body;
    if (!X.mentions(body, job.reference)) return;
    try {
      if (merge(X.parseJson(JSON.parse(body)))) {
        jsonSeen = true;
        send('extension');
      }
    } catch (_) {}
  });

  let timer = null;
  const observer = new MutationObserver(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(scanDom, 500);
  });

  let box = null;
  function badge(text) {
    if (!box) {
      box = document.createElement('div');
      box.style.cssText =
        'position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:360px;padding:10px 12px;border-radius:10px;background:#12161b;color:#e8f6ff;font:13px system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:8px';
      const btn = document.createElement('button');
      btn.textContent = '📷 Lire cette page (OCR)';
      btn.style.cssText = 'padding:6px 10px;border:0;border-radius:6px;background:#00b7ff;color:#001018;font-weight:600;cursor:pointer';
      btn.onclick = () => chrome.runtime.sendMessage({ type: 'ocr', jobId: job && job.id });
      const msg = document.createElement('div');
      msg.className = 'ap-msg';
      box.append(msg, btn);
      document.documentElement.appendChild(box);
    }
    box.querySelector('.ap-msg').textContent = text;
  }

  chrome.runtime.sendMessage({ type: 'job' }, (j) => {
    if (chrome.runtime.lastError || !j) return;
    job = j;
    badge(`Analyse Photo — recherche de ${job.reference} : ouvrez la fiche de l’ébauche.`);
    scanDom();
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  });

  chrome.runtime.onMessage.addListener((m) => {
    if (m && m.type === 'status' && box) badge(m.text);
  });
})();
