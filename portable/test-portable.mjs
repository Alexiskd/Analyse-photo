#!/usr/bin/env node
/**
 * Test de la version portable : serveur hors ligne avec la base cleservia compilée (PGlite) dans un dossier temporaire.
 * Envoi d'une photo, fabricant et référence, puis redémarrage : tout doit être relu depuis la base locale.
 *   node portable/test-portable.mjs   (après « npm run build »)
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const DEPOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dossier = mkdtempSync(join(tmpdir(), 'cleservia-'));
const PORT = 3987;
const URL = `http://127.0.0.1:${PORT}`;

function demarrer() {
  const p = spawn(process.execPath, [join(DEPOT, 'backend', 'dist', 'main.js')], {
    cwd: dossier,
    env: { ...process.env, PORT: String(PORT), HOTE: '127.0.0.1', HORS_LIGNE: '1', CLESERVIA_LOCAL: join(dossier, 'cleservia'), DATABASE_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let journal = '';
  p.stdout.on('data', (d) => (journal += d));
  p.stderr.on('data', (d) => (journal += d));
  p.journal = () => journal;
  return p;
}
async function pret(p) {
  for (let i = 0; i < 240; i++) {
    try {
      const r = await fetch(`${URL}/`);
      if (r.ok) return;
    } catch {
      /* pas encore */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`serveur non démarré :\n${p.journal()}`);
}
const arreter = (p) =>
  new Promise((r) => {
    if (p.exitCode !== null || p.signalCode !== null) return r();
    p.once('exit', () => r());
    p.kill();
  });
const json = async (chemin, init) => {
  const r = await fetch(`${URL}${chemin}`, init);
  const t = await r.text();
  assert.ok(r.ok, `${chemin} → ${r.status} ${t.slice(0, 300)}`);
  return JSON.parse(t);
};
const poste = (chemin, body) => json(chemin, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// Photo de test : clé claire sur fond sombre.
const sharp = createRequire(join(DEPOT, 'backend', 'package.json'))('sharp');
const photo = await sharp({ create: { width: 900, height: 400, channels: 3, background: { r: 40, g: 40, b: 45 } } })
  .composite([{ input: await sharp({ create: { width: 600, height: 120, channels: 3, background: { r: 200, g: 190, b: 150 } } }).png().toBuffer(), left: 150, top: 140 }])
  .jpeg()
  .toBuffer();

let serveur = demarrer();
try {
  await pret(serveur);
  // Message écrit au chargement de cleservia (peut suivre de peu le démarrage du serveur).
  for (let i = 0; i < 60 && !/base chargée/.test(serveur.journal()); i++) await new Promise((r) => setTimeout(r, 500));
  assert.match(serveur.journal(), /base chargée \(postgres\)/, 'la base compilée (PGlite) doit être utilisée');

  const form = new FormData();
  form.append('file', new Blob([photo], { type: 'image/jpeg' }), 'cle.jpg');
  const info = await json('/api/images', { method: 'POST', body: form });
  assert.ok(info.id, 'id du scan');

  const a = await poste(`/api/fab-references/scan/${info.id}`, { fabricant: 'Silca S.p.A.', reference: 'ca 2' });
  assert.equal(a.maniere, 'nouvelle');
  const autre = '00000000-0000-4000-8000-000000000001';
  const b = await poste(`/api/fab-references/scan/${autre}`, { fabricant: 'SILCA', reference: 'CA-2' });
  assert.equal(b.maniere, 'exacte');
  assert.equal(b.scans, 2);

  // Photo enregistrée dans la base compilée (attente de l'enregistrement en arrière-plan).
  let vu = false;
  for (let i = 0; i < 60 && !vu; i++) {
    vu = (await json('/api/learning/photos?limit=20')).some((p) => p.id === info.id);
    if (!vu) await new Promise((r) => setTimeout(r, 500));
  }
  assert.ok(vu, 'scan enregistré dans cleservia');

  await arreter(serveur);
  serveur = demarrer();
  await pret(serveur);
  const refs = await json('/api/fab-references');
  assert.equal(refs.length, 1);
  assert.equal(refs[0].scans, 2);
  // Photo relue depuis la base après redémarrage (rien en mémoire).
  const r = await fetch(`${URL}/api/images/${info.id}`);
  assert.ok(r.ok, `photo relue depuis la base : ${r.status}`);
  console.log('✔ version portable : base compilée, photo, fabricant/référence et redémarrage OK');
} catch (e) {
  console.error(serveur.journal());
  throw e;
} finally {
  await arreter(serveur);
  rmSync(dossier, { recursive: true, force: true });
}
