#!/usr/bin/env node
/**
 * Construit le dossier à copier sur une clé USB : « Analyse Photo clé plate » portable pour Windows (x64) et Mac
 * (Apple Silicon et Intel), sans installation ni internet à l'usage.
 *
 *   node portable/construire-cle-usb.mjs [--sortie cle-usb] [--sans-build] [--zip]
 *
 * À lancer une fois depuis le dépôt, sur n'importe quel ordinateur avec Node 20+ et internet (ou automatiquement par
 * GitHub Actions, workflow « Clé USB »). Contenu produit :
 *   Analyse-photo/
 *     Lancer Analyse-photo (Windows).bat
 *     Lancer Analyse-photo (Mac).command
 *     LISEZ-MOI.txt
 *     app/            serveur compilé, interface compilée, modules (sharp pour Windows et Mac), lanceur
 *     runtime/        Node.js officiel : win-x64/node.exe, mac-arm64/node, mac-x64/node (sommes SHA-256 vérifiées)
 *     donnees/        base cleservia compilée (PGlite) et fichiers du modèle, créés au premier lancement
 */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const ICI = dirname(fileURLToPath(import.meta.url));
const DEPOT = resolve(ICI, '..');
const args = process.argv.slice(2);
const opt = (nom, def) => {
  const i = args.indexOf(nom);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const SORTIE = resolve(DEPOT, opt('--sortie', 'cle-usb'));
const RACINE = join(SORTIE, 'Analyse-photo');
const NODE_MAJEUR = opt('--node', '22');
const etape = (t) => console.log(`\n▶ ${t}`);
const run = (cmd, cwd = DEPOT) => execSync(cmd, { cwd, stdio: 'inherit', env: { ...process.env, npm_config_onnxruntime_node_install_cuda: 'skip' } });

async function telecharger(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} : ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** Extrait un fichier d'une archive .tar.gz (format ustar, comme les archives officielles de Node.js). */
function extraireDuTarGz(tgz, finDuNom) {
  const tar = gunzipSync(tgz);
  let nomLong = null;
  for (let o = 0; o + 512 <= tar.length; ) {
    const entete = tar.subarray(o, o + 512);
    if (entete.every((x) => x === 0)) break;
    const lire = (a, b) => entete.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
    const taille = parseInt(lire(124, 136).trim() || '0', 8);
    const type = lire(156, 157) || '0';
    const prefixe = lire(345, 500);
    let nom = nomLong ?? (prefixe ? `${prefixe}/${lire(0, 100)}` : lire(0, 100));
    nomLong = null;
    const donnees = tar.subarray(o + 512, o + 512 + taille);
    if (type === 'L') nomLong = donnees.toString('utf8').replace(/\0.*$/s, '');
    else if (type === 'x') {
      const m = /\d+ path=([^\n]+)\n/.exec(donnees.toString('utf8'));
      if (m) nomLong = m[1];
    } else if ((type === '0' || type === '\0') && nom.endsWith(finDuNom)) return Buffer.from(donnees);
    o += 512 + Math.ceil(taille / 512) * 512;
  }
  throw new Error(`${finDuNom} absent de l'archive`);
}

async function main() {
  if (!args.includes('--sans-build')) {
    etape('Installation et compilation de l’app (frontend + serveur)');
    run('npm install --no-audit --no-fund');
    run('npm run build');
  }
  if (!existsSync(join(DEPOT, 'backend', 'dist', 'main.js')) || !existsSync(join(DEPOT, 'frontend', 'dist', 'index.html')))
    throw new Error('Compilation absente : lancez sans --sans-build.');

  etape(`Dossier de la clé : ${RACINE}`);
  rmSync(RACINE, { recursive: true, force: true });
  mkdirSync(join(RACINE, 'app', 'backend'), { recursive: true });
  mkdirSync(join(RACINE, 'donnees'), { recursive: true });
  cpSync(join(DEPOT, 'backend', 'dist'), join(RACINE, 'app', 'backend', 'dist'), { recursive: true });
  cpSync(join(DEPOT, 'frontend', 'dist'), join(RACINE, 'app', 'frontend', 'dist'), { recursive: true });

  etape('Modules du serveur (production, sans le détourage IA en ligne)');
  const pkg = JSON.parse(readFileSync(join(DEPOT, 'backend', 'package.json'), 'utf8'));
  // Détourage IA (onnxruntime, binaires par système) : non utilisé par l'app, retiré de la version portable.
  delete pkg.dependencies['@imgly/background-removal-node'];
  delete pkg.devDependencies;
  pkg.scripts = {};
  writeFileSync(join(RACINE, 'app', 'backend', 'package.json'), JSON.stringify(pkg, null, 2));
  const appBackend = join(RACINE, 'app', 'backend');
  run('npm install --omit=dev --no-audit --no-fund --no-package-lock', appBackend);

  // sharp : binaires de Windows et des deux Mac ajoutés (quel que soit l'ordinateur qui construit la clé).
  const sharpPkg = JSON.parse(readFileSync(join(appBackend, 'node_modules', 'sharp', 'package.json'), 'utf8'));
  const opt_ = sharpPkg.optionalDependencies ?? {};
  const cibles = ['@img/sharp-win32-x64', '@img/sharp-darwin-arm64', '@img/sharp-darwin-x64', '@img/sharp-libvips-darwin-arm64', '@img/sharp-libvips-darwin-x64'];
  const specs = cibles.filter((c) => opt_[c]).map((c) => `${c}@${opt_[c]}`);
  if (specs.length !== cibles.length) throw new Error(`Versions sharp introuvables pour : ${cibles.filter((c) => !opt_[c]).join(', ')}`);
  run(`npm install --no-save --force --no-audit --no-fund --no-package-lock ${specs.join(' ')}`, appBackend);
  // Binaires des autres systèmes (Linux…) inutiles sur la clé.
  const img = join(appBackend, 'node_modules', '@img');
  for (const d of existsSync(img) ? readdirSync(img) : []) if (!cibles.some((c) => c.endsWith(`/${d}`)) && d !== 'colour') rmSync(join(img, d), { recursive: true, force: true });

  etape(`Node.js ${NODE_MAJEUR} officiel pour Windows et Mac`);
  const index = JSON.parse((await telecharger('https://nodejs.org/dist/index.json')).toString('utf8'));
  const version = index.find((v) => v.version.startsWith(`v${NODE_MAJEUR}.`))?.version;
  if (!version) throw new Error(`Node ${NODE_MAJEUR} introuvable sur nodejs.org`);
  const base = `https://nodejs.org/dist/${version}`;
  const sommes = new Map(
    (await telecharger(`${base}/SHASUMS256.txt`))
      .toString('utf8')
      .trim()
      .split('\n')
      .map((l) => l.trim().split(/\s+/).reverse()),
  );
  const verifie = (nom, b) => {
    if (sommes.get(nom) !== sha256(b)) throw new Error(`Somme SHA-256 fausse pour ${nom}`);
    return b;
  };
  const win = join(RACINE, 'runtime', 'win-x64');
  mkdirSync(win, { recursive: true });
  writeFileSync(join(win, 'node.exe'), verifie('win-x64/node.exe', await telecharger(`${base}/win-x64/node.exe`)));
  for (const arch of ['arm64', 'x64']) {
    const nom = `node-${version}-darwin-${arch}.tar.gz`;
    const tgz = verifie(nom, await telecharger(`${base}/${nom}`));
    const dossier = join(RACINE, 'runtime', `mac-${arch}`);
    mkdirSync(dossier, { recursive: true });
    writeFileSync(join(dossier, 'node'), extraireDuTarGz(tgz, '/bin/node'));
    chmodSync(join(dossier, 'node'), 0o755);
  }
  console.log(`Node.js ${version} : Windows x64, Mac arm64, Mac x64 (sommes vérifiées).`);

  etape('Lanceurs et notice');
  copyFileSync(join(ICI, 'lanceur.cjs'), join(RACINE, 'app', 'lanceur.cjs'));
  copyFileSync(join(ICI, 'Lancer Analyse-photo (Windows).bat'), join(RACINE, 'Lancer Analyse-photo (Windows).bat'));
  copyFileSync(join(ICI, 'Lancer Analyse-photo (Mac).command'), join(RACINE, 'Lancer Analyse-photo (Mac).command'));
  chmodSync(join(RACINE, 'Lancer Analyse-photo (Mac).command'), 0o755);
  copyFileSync(join(ICI, 'LISEZ-MOI.txt'), join(RACINE, 'LISEZ-MOI.txt'));
  writeFileSync(join(RACINE, 'app', 'VERSION.txt'), `Analyse Photo clé plate — portable\nNode.js ${version}\nConstruit le ${new Date().toISOString()}\n`);

  if (args.includes('--zip')) {
    etape('Archive zip (droits d’exécution du Mac gardés)');
    rmSync(join(SORTIE, 'Analyse-photo.zip'), { force: true });
    run('zip -r -y -q Analyse-photo.zip Analyse-photo', SORTIE);
  }
  console.log(`\n✔ Prêt : copiez le dossier « ${RACINE} » sur la clé USB.`);
}

main().catch((e) => {
  console.error(`\n✖ ${e.message}`);
  process.exit(1);
});
