// Monde de la page (MAIN) : écoute les réponses JSON des API internes du catalogue (fetch et XHR)
// que la page charge elle-même, et les transmet au script de l'extension. Aucune requête supplémentaire.
(() => {
  if (window.__apHook) return;
  window.__apHook = true;
  const MAX = 2_000_000;
  const post = (url, text) => {
    if (!text || text.length > MAX) return;
    const t = text.trimStart();
    if (t[0] !== '{' && t[0] !== '[') return;
    window.postMessage({ __apHook: true, url: String(url), body: text }, location.origin);
  };
  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      const type = res.headers.get('content-type') || '';
      if (type.includes('json')) res.clone().text().then((t) => post(res.url, t)).catch(() => {});
    } catch (_) {}
    return res;
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__apUrl = url;
    this.addEventListener('load', () => {
      try {
        const type = this.getResponseHeader('content-type') || '';
        if (!type.includes('json')) return;
        if (this.responseType === '' || this.responseType === 'text') post(this.__apUrl, this.responseText);
        else if (this.responseType === 'json' && this.response) post(this.__apUrl, JSON.stringify(this.response));
      } catch (_) {}
    });
    return open.call(this, method, url, ...rest);
  };
})();
