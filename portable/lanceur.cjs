/**
 * Lanceur du logiciel portable « Analyse Photo clé plate » (clé USB, Windows et Mac, sans internet).
 *
 * Démarre le serveur de l'app sur cet ordinateur seulement (127.0.0.1), avec la base cleservia compilée (PGlite) dans
 * le dossier « donnees » de la clé, puis ouvre l'app dans sa propre fenêtre (Edge ou Chrome en mode application, sinon
 * le navigateur par défaut). Fermer cette fenêtre arrête le logiciel. Rien n'est installé sur l'ordinateur.
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const CLE = path.resolve(__dirname, '..');
const DONNEES = path.join(CLE, 'donnees');
const PORT = Number(process.env.PORT || 3870);
const ADRESSE = `http://127.0.0.1:${PORT}/`;

/** Le serveur répond-il déjà (logiciel déjà ouvert) ? */
function repond() {
  return new Promise((resolve) => {
    const req = http.get(ADRESSE, { timeout: 1500 }, (res) => {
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

async function attendre(ms) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (await repond()) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/** Navigateur capable d'ouvrir l'app dans sa propre fenêtre (mode application). */
function navigateurApp() {
  const ok = (p) => p && fs.existsSync(p);
  if (process.platform === 'win32') {
    const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
    const relatifs = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe'];
    for (const r of relatifs) for (const b of bases) if (ok(path.join(b, r))) return path.join(b, r);
  } else if (process.platform === 'darwin') {
    const apps = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
    for (const a of apps) if (ok(a) || ok(path.join(os.homedir(), a))) return ok(a) ? a : path.join(os.homedir(), a);
  }
  return null;
}

/** Ouvre la fenêtre de l'app ; rend le processus de la fenêtre quand elle est à part (sinon null). */
function ouvrir() {
  const nav = navigateurApp();
  if (nav) {
    // Profil à part (dossier temporaire de l'ordinateur) : vraie fenêtre de logiciel, sans onglets ni barre d'adresse.
    const profil = path.join(os.tmpdir(), 'analyse-photo-fenetre');
    const p = spawn(nav, [`--app=${ADRESSE}`, `--user-data-dir=${profil}`, '--no-first-run', '--no-default-browser-check', '--window-size=1400,900'], {
      stdio: 'ignore',
      detached: false,
    });
    p.on('error', () => ouvrirParDefaut());
    return p;
  }
  ouvrirParDefaut();
  return null;
}

function ouvrirParDefaut() {
  if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', ADRESSE], { stdio: 'ignore', detached: true }).unref();
  else if (process.platform === 'darwin') spawn('open', [ADRESSE], { stdio: 'ignore', detached: true }).unref();
  else spawn('xdg-open', [ADRESSE], { stdio: 'ignore', detached: true }).unref();
}

async function main() {
  fs.mkdirSync(DONNEES, { recursive: true });
  if (await repond()) {
    // Déjà ouvert : seulement une nouvelle fenêtre.
    ouvrir();
    setTimeout(() => process.exit(0), 3000);
    return;
  }
  // Clé de chiffrement des jetons gardée sur la clé (les sessions survivent à un redémarrage).
  const secret = path.join(DONNEES, 'secret.txt');
  if (!fs.existsSync(secret)) fs.writeFileSync(secret, crypto.randomBytes(32).toString('hex'));
  Object.assign(process.env, {
    PORT: String(PORT),
    HOTE: '127.0.0.1',
    HORS_LIGNE: '1',
    NODE_ENV: 'production',
    CLESERVIA_LOCAL: path.join(DONNEES, 'cleservia'),
    JWT_SECRET: fs.readFileSync(secret, 'utf8').trim(),
  });
  delete process.env.DATABASE_URL;
  delete process.env.REMBG_SERVICE_URL;
  // Fichiers annexes (perceptrons, références, ébauches…) dans « donnees/data » sur la clé.
  process.chdir(DONNEES);
  console.log('Analyse Photo clé plate — version portable hors ligne');
  console.log(`Données : ${DONNEES}`);
  console.log('Fermez la fenêtre de l’app (ou cette fenêtre) pour arrêter le logiciel.\n');
  require(path.join(CLE, 'app', 'backend', 'dist', 'main.js'));
  if (!(await attendre(120000))) {
    console.error('Le serveur n’a pas démarré : voir les messages ci-dessus.');
    return;
  }
  const debut = Date.now();
  const fenetre = ouvrir();
  // Fenêtre à part fermée → logiciel arrêté (si elle s'est fermée tout de suite, elle a rejoint un navigateur ouvert :
  // le logiciel reste alors ouvert jusqu'à la fermeture de cette fenêtre-ci).
  fenetre?.on('exit', () => {
    if (Date.now() - debut > 8000) {
      console.log('Fenêtre fermée : arrêt du logiciel.');
      process.exit(0);
    }
  });
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
