import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const rawClientGeminiKey = env.VITE_GEMINI_API_KEY || env.GEMINI_API_KEY || '';
  const resolvedClientGeminiKey = rawClientGeminiKey
    .replace(/[\u200B-\u200D\uFEFF\r\n\t]/g, '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
  return {
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(resolvedClientGeminiKey),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        manifestFilename: 'manifest.json',
        injectRegister: false,
        includeAssets: ['logo.png', 'favicon.ico', 'icon-192.png', 'apple-touch-icon.png'],
        manifest: {
          id: '/',
          name: 'مسابقة ابوالفواطم',
          short_name: 'ابوالفواطم',
          description: 'منصة مسابقات ثقافية تفاعلية بنظام الفرق والجولات الموثقة',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          background_color: '#FAF7F2',
          theme_color: '#0B192C',
          orientation: 'any',
          dir: 'rtl',
          lang: 'ar',
          icons: [
            {
              src: '/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          // Keep initial precache strictly lightweight (core shell only — no heavy images or dynamic uploads)
          globPatterns: ['**/*.{js,css,html}'],
          globIgnores: ['**/share-banner.png', '**/assets/aistudio/**', '**/*.map'],
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /\/manifest\.json$/],
          runtimeCaching: [
            {
              urlPattern: /^\/api\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/(logo\.png|manifest\.json|icon-(192|512)\.png|pwa-(192x192|512x512|maskable-512x512)\.png|apple-touch-icon\.png|favicon\.ico)(\?.*)?$/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'pwa-branding-fresh',
                networkTimeoutSeconds: 3,
                expiration: {
                  maxEntries: 12,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 8,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 16,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
        'lucide-react',
        'framer-motion',
        'recharts',
        'qrcode.react',
        'canvas-confetti',
        '@simplewebauthn/browser',
        '@google/genai',
      ],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
