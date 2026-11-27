import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const API_TARGET = process.env.STUDIO_API_URL ?? 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // Todo /api (estudio + WordPress completo) va a la API. Se conserva el Host
    // (localhost:5173) para que WordPress genere URLs con el origen del panel.
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: false, xfwd: false },
    },
  },
  preview: { port: 5173, strictPort: true },
});
