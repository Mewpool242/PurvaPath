import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const backendPort = process.env.APP_PORT || '8010';
const backendTarget = `http://127.0.0.1:${backendPort}`;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': backendTarget,
      '/tiles': backendTarget,
      '/static': backendTarget,
      '/sw.js': backendTarget,
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
