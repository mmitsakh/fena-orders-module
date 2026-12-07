import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Use the shared package from source (types, schemas, pricing helpers).
    alias: { '@fena/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) },
  },
  server: {
    port: 5173,
    // Same-origin API calls in development; the API runs on :3000.
    proxy: { '/api': process.env.API_URL ?? 'http://localhost:3000' },
  },
});
