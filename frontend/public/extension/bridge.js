// Page d'Analyse Photo : pont entre l'application (window.postMessage) et l'extension.
(() => {
  const VERSION = chrome.runtime.getManifest().version;
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.ap !== 'to-ext') return;
    const m = e.data;
    if (m.type === 'ping') {
      window.postMessage({ ap: 'from-ext', type: 'pong', version: VERSION }, location.origin);
      return;
    }
    if (m.type === 'lookup' || m.type === 'cancel') {
      chrome.runtime.sendMessage({ ...m, apiBase: location.origin }, (r) => {
        window.postMessage({ ap: 'from-ext', type: 'ack', ok: !chrome.runtime.lastError && !!r, request: m.type }, location.origin);
      });
    }
  });
  chrome.runtime.onMessage.addListener((m) => {
    if (m && (m.type === 'result' || m.type === 'progress')) window.postMessage({ ap: 'from-ext', ...m }, location.origin);
  });
  // Annonce l'extension dès le chargement (l'app peut aussi la sonder par « ping »).
  window.postMessage({ ap: 'from-ext', type: 'pong', version: VERSION }, location.origin);
})();
