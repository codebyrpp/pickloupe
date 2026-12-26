import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const webPkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};
const serverPort = process.env.PICKLOUPE_SERVER_PORT || '4173';
const PWA_ORIGIN = 'https://pickloupe.pavanpitiwaduge.com';

function pwaHeadAndRedirectsPlugin(): Plugin {
  return {
    name: 'pickloupe-pwa-head-and-redirects',
    transformIndexHtml(html) {
      const stripped = html
        .replace(/<link[^>]*href="https:\/\/fonts\.googleapis\.com[^"]*"[^>]*>\s*/gi, '')
        .replace(/<link[^>]*href="https:\/\/fonts\.gstatic\.com[^"]*"[^>]*>\s*/gi, '');
      return stripped.replace(
        '</head>',
        `    <link rel="canonical" href="${PWA_ORIGIN}/" />\n  </head>`
      );
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '_redirects',
        source: '/* /index.html 200\n',
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const isPwa = mode === 'pwa' || process.env.VITE_RUNTIME === 'web';

  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(isPwa
        ? [
            pwaHeadAndRedirectsPlugin(),
            VitePWA({
              registerType: 'autoUpdate',
              injectRegister: 'auto',
              includeAssets: ['favicon.svg', 'pwa-192x192.png', 'pwa-512x512.png'],
              manifest: {
                id: '/',
                name: 'PickLoupe',
                short_name: 'PickLoupe',
                description: 'Local-first photo culling and side-by-side comparison.',
                start_url: '/',
                scope: '/',
                display: 'standalone',
                background_color: '#141210',
                theme_color: '#141210',
                icons: [
                  {
                    src: '/pwa-192x192.png',
                    sizes: '192x192',
                    type: 'image/png',
                  },
                  {
                    src: '/pwa-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                  },
                  {
                    src: '/pwa-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'maskable',
                  },
                ],
              },
              workbox: {
                globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
                navigateFallback: '/index.html',
                navigateFallbackDenylist: [/^\/api\//, /^\/ws/],
              },
            }),
          ]
        : []),
    ],
    define: {
      __PICKLOUPE_RUNTIME__: JSON.stringify(isPwa ? 'web' : 'server'),
      __PICKLOUPE_VERSION__: JSON.stringify(webPkg.version),
    },
    worker: {
      format: 'es',
    },
    server: {
      host: true,
      port: Number(process.env.PICKLOUPE_WEB_PORT || (isPwa ? 5174 : 5173)),
      ...(isPwa
        ? {}
        : {
            proxy: {
              '/api': {
                target: `http://127.0.0.1:${serverPort}`,
                changeOrigin: true,
              },
              '/ws': {
                target: `ws://127.0.0.1:${serverPort}`,
                ws: true,
              },
            },
          }),
    },
    build: {
      outDir: isPwa ? 'dist-pwa' : 'dist',
      emptyOutDir: true,
    },
  };
});
