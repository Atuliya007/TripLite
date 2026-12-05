import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const configDirectory = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: configDirectory,
  define: { 'import.meta.env.VITE_APP_TIME_ZONE': JSON.stringify(process.env.APP_TIME_ZONE || 'Asia/Kolkata') },
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.TRIPLITE_CLIENT_PORT) || 5173,
    proxy: { '/api': { target: process.env.TRIPLITE_API_TARGET || 'http://127.0.0.1:3000', changeOrigin: false } },
  },
  build: { outDir: resolve(configDirectory, '../dist/client'), emptyOutDir: true },
});
