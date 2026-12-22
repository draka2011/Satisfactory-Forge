import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const base = process.env.GITHUB_PAGES === 'true' ? '/Satisfactory-Forge/' : '/';
const isInGameModBuild = process.env.INGAME_MOD === 'true';

export default defineConfig({
  base,
  publicDir: isInGameModBuild ? false : 'public',
  plugins: [
    react(),
    tailwindcss(),
    ...(!isInGameModBuild
      ? [
          VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png'],
      manifest: {
        id: base,
        name: 'Satisfactory Forge — Factory Modeler & Flow Simulator',
        short_name: 'Satisfactory Forge',
        description:
          'Multi-mod Satisfactory 1.2+ Factory Modeler, HiGHS Flow Simulator, and Physical Blueprint Layout Planner',
        theme_color: '#161b24',
        background_color: '#0e1219',
        display: 'standalone',
        orientation: 'any',
        start_url: base,
        scope: base,
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        // Allow caching highs.wasm (~4.15 MB) so offline solving works out of the box
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        globPatterns: [
          '**/*.{js,css,html,wasm}',
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-*.png',
        ],
        runtimeCaching: [
          {
            urlPattern: /\/profiles\/[^/]+\/profile\.json$/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'sf-forge-profiles-v2',
              networkTimeoutSeconds: 4,
              expiration: {
                maxEntries: 16,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
          {
            urlPattern: /\/profiles\/[^/]+\/icons\/.*\.(?:png|webp|svg)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'sf-forge-icons-v1',
              expiration: {
                maxEntries: 2500,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
        ],
      },
          }),
        ]
      : []),
  ],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['highs'],
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/@xyflow/')) return 'vendor-xyflow';
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/scheduler/') ||
            id.includes('node_modules/zustand/')
          ) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/lucide-react/') || id.includes('node_modules/@dagrejs/')) {
            return 'vendor-ui';
          }
          return undefined;
        },
      },
    },
  },
});
