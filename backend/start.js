// Lance le serveur avec ses réglages mémoire écrits en dur (plus de variable à fixer sur Render).
// MALLOC_ARENA_MAX doit être posé avant le démarrage de Node : glibc le lit au lancement du processus.
const { spawn } = require('node:child_process');
const { join } = require('node:path');

const enfant = spawn(process.execPath, [join(__dirname, 'dist', 'main.js')], {
  stdio: 'inherit',
  env: { ...process.env, MALLOC_ARENA_MAX: '2' },
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => enfant.kill(s));
enfant.on('exit', (code, signal) => (signal ? process.kill(process.pid, signal) : process.exit(code ?? 0)));
