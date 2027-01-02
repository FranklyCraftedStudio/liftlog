import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/lucide-react/')) {
            return 'icons';
          }
          if (id.includes('node_modules/zxing-wasm/')) {
            return 'barcode-scanner';
          }
          return undefined;
        },
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png'],
      manifest: {
        name: 'LiftLog — Gym Workout & Nutrition Logger',
        short_name: 'LiftLog',
        description: 'Fast, one-handed gym workout & nutrition logger synced directly to Google Sheets.',
        theme_color: '#09090b',
        background_color: '#09090b',
        display: 'standalone',
        orientation: 'portrait',
        scope: './',
        start_url: './',
        shortcuts: [
          {
            name: 'Today\'s Nutrition',
            short_name: 'Nutrition',
            description: 'Open today\'s food log and macro targets',
            url: './?tab=nutrition',
            icons: [{ src: './pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Log Workout Set',
            short_name: 'Workout',
            description: 'Jump straight into the active lifting queue',
            url: './?tab=queue',
            icons: [{ src: './pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Weekly Stats',
            short_name: 'Stats',
            description: 'View TDEE, weight trend, check-in and progress',
            url: './?tab=stats',
            icons: [{ src: './pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
        share_target: {
          action: './?share=1',
          method: 'GET',
          enctype: 'application/x-www-form-urlencoded',
          params: {
            title: 'title',
            text: 'text',
            url: 'url',
          },
        },
        icons: [
          {
            src: './icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
          {
            src: './pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: './pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        // Precache core app shell; cache the 959 KB ZXing WASM binary on-demand via runtimeCaching
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [
          {
            urlPattern: /\.wasm$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'liftlog-wasm-cache-v1',
              expiration: {
                maxEntries: 4,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
});
