#!/usr/bin/env node
/**
 * Prépare le dossier « build-app » du logiciel de bureau : serveur et interface compilés (npm run build à la racine),
 * modules de production du serveur pour le système qui construit (Windows → installateur Windows, Mac → Mac), lanceur
 * Electron. Le détourage IA en ligne (onnxruntime) n'est pas inclus : l'app ne l'utilise pas.
 */
import { execSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ICI = dirname(fileURLToPath(import.meta.url));
const DEPOT = resolve(ICI, '..');
const APP = join(ICI, 'build-app');
for (const f of ['backend/dist/main.js', 'frontend/dist/index.html'])
  if (!existsSync(join(DEPOT, f))) throw new Error(`${f} absent : lancez « npm install && npm run build » à la racine du dépôt.`);

rmSync(APP, { recursive: true, force: true });
mkdirSync(join(APP, 'backend'), { recursive: true });
cpSync(join(DEPOT, 'backend', 'dist'), join(APP, 'backend', 'dist'), { recursive: true });
cpSync(join(DEPOT, 'frontend', 'dist'), join(APP, 'frontend', 'dist'), { recursive: true });
copyFileSync(join(ICI, 'main.cjs'), join(APP, 'main.cjs'));

const back = JSON.parse(readFileSync(join(DEPOT, 'backend', 'package.json'), 'utf8'));
const desk = JSON.parse(readFileSync(join(ICI, 'package.json'), 'utf8'));
const deps = { ...back.dependencies };
delete deps['@imgly/background-removal-node'];
writeFileSync(
  join(APP, 'package.json'),
  JSON.stringify(
    {
      name: 'analyse-photo',
      productName: 'Analyse Photo clé plate',
      version: desk.version,
      description: 'Analyse Photo clé plate — logiciel hors ligne (base cleservia intégrée)',
      author: 'Maison Bouvet',
      main: 'main.cjs',
      dependencies: deps,
    },
    null,
    2,
  ),
);
execSync('npm install --omit=dev --no-audit --no-fund --no-package-lock', { cwd: APP, stdio: 'inherit' });
console.log(`✔ build-app prêt (${process.platform}-${process.arch})`);
