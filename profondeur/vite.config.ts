import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Servie par NestJS sous /profondeur/ en production (voir backend/src/app.module.ts).
export default defineConfig({
  base: '/profondeur/',
  plugins: [react()],
  server: { port: 5174 },
});
