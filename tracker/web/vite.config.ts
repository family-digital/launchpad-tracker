import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

import { TRACKER_THEME_CSS } from './src/tracker/theme.ts';

/**
 * The Tracker's colours as a stylesheet of their own (`src/tracker/theme.ts` is
 * the one source): imported as `virtual:tracker-theme.css`, it is bundled with
 * the rest of the CSS, so the page never makes a `<style>` and the server's
 * Content-Security-Policy keeps `style-src 'self'` for stylesheets.
 */
const THEME = 'virtual:tracker-theme.css';
const trackerTheme = (): Plugin => ({
  name: 'tracker-theme',
  resolveId: (id) => (id === THEME ? `\0${THEME}` : null),
  load: (id) => (id === `\0${THEME}` ? TRACKER_THEME_CSS : null),
});

const server = 'http://localhost:3000';

// The pages, built into dist/web for the server to serve on its own origin. `npm run dev:web` serves them with the
// server's calls passed through to `npm run dev` on port 3000.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), trackerTheme()],
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: {
    proxy: {
      '/api': server,
      '/healthz': server,
      // The sign-in link alone: `/sign-in-failed` is a page of the app's.
      '^/sign-in(\\?.*)?$': server,
    },
  },
});
