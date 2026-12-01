/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { maplibreFiles } from './scripts/vite-maplibre';

export default defineConfig({
  // "/" locally; the GitHub Pages build sets /doorstep/.
  base: process.env.DOORSTEP_BASE || '/',
  plugins: [react(), maplibreFiles()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  test: { include: ['tests/**/*.test.{ts,tsx}'] },
});
