/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const brand = JSON.parse(readFileSync(new URL('../brand.config.json', import.meta.url), 'utf8'));

export default defineConfig(({ mode }) => {
  // The same variable names as the legacy app and Vercel (see .env.example).
  // Only these two are put into the bundle; nothing else from .env is exposed.
  const env = { ...loadEnv(mode, root, 'CRAVE_'), ...process.env };
  const url = env.CRAVE_SUPABASE_URL ?? '';
  const key = env.CRAVE_SUPABASE_PUBLISHABLE_KEY ?? '';
  if (/service_role|sb_secret_/.test(key)) throw new Error('CRAVE_SUPABASE_PUBLISHABLE_KEY must be the publishable key');

  const ownerManifest = JSON.stringify({
    id: '/owner', name: `${brand.name} Owner`, short_name: 'Owner', description: `${brand.name} sales, live`, start_url: '/owner', scope: '/owner', display: 'standalone',
    orientation: 'portrait', theme_color: brand.theme.background, background_color: brand.theme.background,
    icons: [['any', '/icon.png'], ['maskable', '/icon-phone.png']].map(([purpose, src]) => ({ src, sizes: '512x512', type: 'image/png', purpose })),
  });

  return {
    define: {
      __SUPABASE_URL__: JSON.stringify(url),
      __SUPABASE_KEY__: JSON.stringify(key),
      __BRAND_DEFAULTS__: JSON.stringify(brand),
    },
    plugins: [
      react(),
      {
        name: 'brand-title',
        transformIndexHtml: (html: string) =>
          html.replace('%BRAND_NAME%', String(brand.name).replace(/[<>&"]/g, '')),
      },
      {
        // /owner is installable as an app of its own (src/lib/ownerApp.ts).
        name: 'owner-manifest',
        generateBundle() { this.emitFile({ type: 'asset', fileName: 'owner.webmanifest', source: ownerManifest }); },
        configureServer(server) {
          server.middlewares.use('/owner.webmanifest', (_req, res) => { res.setHeader('content-type', 'application/manifest+json'); res.end(ownerManifest); });
        },
      },
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.png', 'icon-phone.png', 'logo.png'],
        manifest: {
          name: `${brand.name} POS`,
          short_name: brand.name,
          description: `${brand.name} point of sale`,
          theme_color: brand.theme.background,
          background_color: brand.theme.background,
          display: 'standalone',
          orientation: 'any',
          start_url: '/',
          icons: [
            { src: 'icon.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'icon-phone.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          importScripts: ['/push-sw.js'], // messages of the owner app
          globIgnores: ['**/reportPdf-*.js', '**/reportExcel-*.js'], // large, only for the owner, loaded when wanted
          navigateFallback: '/index.html',
          // Never cache Supabase API calls in the service worker: data must be live.
          navigateFallbackDenylist: [/^\/api\//],
        },
      }),
    ],
    build: { chunkSizeWarningLimit: 800 },
    server: { port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'db/**/*.test.ts'],
      // The screens (pages, ui) are tested in a real browser by Playwright, not here.
      coverage: {
        provider: 'v8', reporter: ['text', 'json-summary'], reportsDirectory: 'coverage',
        include: ['src/lib/**', 'src/data/**', 'src/auth/**', '../backup/lib.mjs'], exclude: ['**/*.test.*', '**/database.types.ts', '**/types.ts'],
      },
    },
  };
});
