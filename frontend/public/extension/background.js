// Service worker : recherche en cours, ouverture des pages catalogue, envoi des cotes à Analyse Photo,
// capture d'écran + OCR (serveur) à la demande.
const state = { job: null };

async function saveJob(job) {
  state.job = job;
  await chrome.storage.session.set({ job });
}
async function loadJob() {
  if (state.job) return state.job;
  const { job } = await chrome.storage.session.get('job');
  state.job = job || null;
  return state.job;
}

async function post(job, path, body) {
  const res = await fetch(job.apiBase + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + job.token },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

const toApp = (job, msg) => job && job.appTabId != null && chrome.tabs.sendMessage(job.appTabId, msg).catch(() => {});

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    if (m.type === 'lookup') {
      if (!m.reference || !m.token || !Array.isArray(m.urls) || !m.urls.length) return reply(false);
      const job = { id: crypto.randomUUID(), reference: m.reference, brand: m.brand, token: m.token, apiBase: m.apiBase, appTabId: sender.tab && sender.tab.id };
      await saveJob(job);
      await chrome.tabs.create({ url: m.urls[0], active: true });
      return reply(true);
    }
    if (m.type === 'cancel') {
      await saveJob(null);
      return reply(true);
    }
    const job = await loadJob();
    if (m.type === 'job') return reply(job ? { id: job.id, reference: job.reference } : null);
    if (!job || (m.jobId && m.jobId !== job.id)) return reply(false);
    if (m.type === 'found') {
      try {
        const saved = await post(job, '/api/catalogs/contribute', { reference: job.reference, brand: job.brand, dimensions: m.dimensions, url: m.url, method: 'extension' });
        toApp(job, { type: 'result', reference: job.reference, dimensions: saved.dimensions, url: m.url, method: 'extension' });
      } catch (e) {
        toApp(job, { type: 'progress', text: 'Envoi refusé : ' + e.message });
      }
      return reply(true);
    }
    if (m.type === 'ocr') {
      await ocr(job, sender.tab);
      return reply(true);
    }
    reply(false);
  })();
  return true; // réponse asynchrone
});

async function ocr(job, tab) {
  if (!tab) return;
  const say = (text) => chrome.tabs.sendMessage(tab.id, { type: 'status', text }).catch(() => {});
  try {
    say('Capture et lecture OCR…');
    const image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const res = await post(job, '/api/catalogs/ocr', { reference: job.reference, brand: job.brand, image, url: tab.url });
    const n = Object.keys(res.dimensions || {}).length;
    say(n ? `OCR : ${n} cote(s) lue(s).` : res.mentionsReference ? 'OCR : référence vue, aucune cote lisible.' : 'OCR : la référence n’apparaît pas à l’écran.');
    if (n && res.mentionsReference) toApp(job, { type: 'result', reference: job.reference, dimensions: res.dimensions, url: tab.url, method: 'ocr' });
  } catch (e) {
    say('OCR impossible : ' + e.message);
  }
}

// Clic sur l'icône de l'extension : OCR de l'onglet affiché pour la recherche en cours.
chrome.action.onClicked.addListener(async (tab) => {
  const job = await loadJob();
  if (job) await ocr(job, tab);
});
