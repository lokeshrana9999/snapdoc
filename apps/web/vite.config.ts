import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const SERVER = `http://127.0.0.1:${process.env.PORT ?? 3000}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [{
      // The Markdown codec also runs in a worker, where the browser export's DOM decoder cannot run.
      find: /^decode-named-character-reference$/,
      replacement: fileURLToPath(import.meta.resolve('decode-named-character-reference')),
    }],
  },
  server: {
    port: 5173,
    // The AI guard (apps/server/src/routes/ai-guard.ts) trusts proxied requests from this exact port.
    strictPort: true,
    proxy: { '/api': SERVER },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
