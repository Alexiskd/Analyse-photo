import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Le code partagé avec le serveur (types, mesure, vision) vit dans ../shared.
  server: { fs: { allow: ['..'] }, proxy: { '/api': 'http://localhost:3000' } },
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
