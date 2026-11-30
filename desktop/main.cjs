/**
 * Logiciel de bureau « Analyse Photo clé plate » (Electron) : installé sur l'ordinateur, il fonctionne sans internet et
 * sans Render. Le serveur de l'app tourne dans le logiciel lui-même, sur cet ordinateur seulement (127.0.0.1), avec la
 * base cleservia compilée (PGlite, PostgreSQL en WebAssembly) rangée dans le dossier de données du logiciel. Toute
 * requête vers internet est bloquée.
 *
 * --autotest : démarre sans fenêtre, vérifie la base, l'envoi d'une photo et les références, écrit le résultat dans
 * AUTOTEST_SORTIE puis quitte (utilisé par la construction automatique sur GitHub).
 */
'use strict';
const { app, BrowserWindow, Menu, dialog, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const crypto = require('node:crypto');

const AUTOTEST = process.argv.includes('--autotest');
if (!AUTOTEST && !app.requestSingleInstanceLock()) app.quit();

/** Port libre sur cet ordinateur. */
function portLibre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function repond(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode !== undefined && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function attendre(url, ms) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (await repond(url)) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

/** Démarre le serveur de l'app dans le logiciel ; rend son adresse et le dossier des données. */
async function demarrerServeur() {
  const donnees = AUTOTEST ? fs.mkdtempSync(path.join(os.tmpdir(), 'analyse-photo-test-')) : app.getPath('userData');
  fs.mkdirSync(donnees, { recursive: true });
  const secret = path.join(donnees, 'secret.txt');
  if (!fs.existsSync(secret)) fs.writeFileSync(secret, crypto.randomBytes(32).toString('hex'));
  const port = await portLibre();
  Object.assign(process.env, {
    PORT: String(port),
    HOTE: '127.0.0.1',
    HORS_LIGNE: '1',
    NODE_ENV: 'production',
    CLESERVIA_LOCAL: path.join(donnees, 'cleservia'),
    JWT_SECRET: fs.readFileSync(secret, 'utf8').trim(),
  });
  for (const k of ['DATABASE_URL', 'REMBG_SERVICE_URL', 'CORS_ORIGINS']) delete process.env[k];
  // Fichiers du modèle (perceptrons, références…) dans le dossier de données du logiciel.
  process.chdir(donnees);
  require(path.join(__dirname, 'backend', 'dist', 'main.js'));
  const url = `http://127.0.0.1:${port}`;
  if (!(await attendre(`${url}/`, 180000))) throw new Error('le serveur interne n’a pas démarré');
  return { url, donnees };
}

/** Aucun accès à internet : seules les adresses de cet ordinateur sont permises. */
function bloquerInternet() {
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => {
    let u;
    try {
      u = new URL(d.url);
    } catch {
      return cb({ cancel: true });
    }
    const reseau = ['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol);
    cb({ cancel: reseau && !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) });
  });
}

function fenetre(url) {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 360,
    minHeight: 480,
    title: 'Analyse Photo clé plate',
    autoHideMenuBar: true,
    backgroundColor: '#0f172a',
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, cible) => {
    if (!cible.startsWith(url)) e.preventDefault();
  });
  win.once('ready-to-show', () => win.show());
  win.loadURL(`${url}/`);
  return win;
}

/** Vérification complète sans fenêtre (construction automatique). */
async function autotest({ url }) {
  const ok = (c, m) => {
    if (!c) throw new Error(m);
  };
  const json = async (chemin, init) => {
    const r = await fetch(`${url}${chemin}`, init);
    const t = await r.text();
    ok(r.ok, `${chemin} → ${r.status} ${t.slice(0, 300)}`);
    return JSON.parse(t);
  };
  const poste = (chemin, body) => json(chemin, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const page = await fetch(`${url}/`).then((r) => r.text());
  ok(page.includes('<div id="root"'), 'interface absente');
  const sharp = require(path.join(__dirname, 'node_modules', 'sharp'));
  const cle = await sharp({ create: { width: 600, height: 120, channels: 3, background: { r: 200, g: 190, b: 150 } } }).png().toBuffer();
  const photo = await sharp({ create: { width: 900, height: 400, channels: 3, background: { r: 40, g: 40, b: 45 } } }).composite([{ input: cle, left: 150, top: 140 }]).jpeg().toBuffer();
  const form = new FormData();
  form.append('file', new Blob([photo], { type: 'image/jpeg' }), 'cle.jpg');
  const info = await json('/api/images', { method: 'POST', body: form });
  ok(info.id, 'photo non enregistrée');
  const a = await poste(`/api/fab-references/scan/${info.id}`, { fabricant: 'Silca S.p.A.', reference: 'ca 2' });
  const b = await poste('/api/fab-references/scan/00000000-0000-4000-8000-000000000001', { fabricant: 'SILCA', reference: 'CA-2' });
  ok(a.maniere === 'nouvelle' && b.maniere === 'exacte' && b.scans === 2, `références : ${JSON.stringify([a, b])}`);
  let vu = false;
  for (let i = 0; i < 60 && !vu; i++) {
    vu = (await json('/api/learning/photos?limit=20')).some((p) => p.id === info.id);
    if (!vu) await new Promise((r) => setTimeout(r, 500));
  }
  ok(vu, 'scan absent de la base cleservia');
  const img = await fetch(`${url}/api/images/${info.id}`);
  ok(img.ok, `photo illisible : ${img.status}`);
  return { ok: true, electron: process.versions.electron, node: process.versions.node, plateforme: `${process.platform}-${process.arch}` };
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(
    process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }])
      : null,
  );
  bloquerInternet();
  let serveur;
  try {
    serveur = await demarrerServeur();
  } catch (e) {
    if (AUTOTEST) {
      fs.writeFileSync(process.env.AUTOTEST_SORTIE || 'autotest.json', JSON.stringify({ ok: false, erreur: String(e && e.stack) }));
      return app.exit(1);
    }
    dialog.showErrorBox('Analyse Photo clé plate', `Démarrage impossible : ${e && e.message}`);
    return app.exit(1);
  }
  if (AUTOTEST) {
    const res = await autotest(serveur).catch((e) => ({ ok: false, erreur: String(e && e.stack) }));
    fs.writeFileSync(process.env.AUTOTEST_SORTIE || 'autotest.json', JSON.stringify(res, null, 2));
    return app.exit(res.ok ? 0 : 1);
  }
  let win = fenetre(serveur.url);
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) win = fenetre(serveur.url);
  });
});

app.on('window-all-closed', () => app.quit());
