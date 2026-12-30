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
const SEO_TITLE = 'PickLoupe — Local-First Photo Culling & Side-by-Side Comparison';
const SEO_DESCRIPTION =
  'Cull and compare local photo folders directly in your browser or desktop app with zero uploads. Triage with keyboard or phone remote, compare bursts side by side with synced zoom, and export keeps without touching your original folders.';

function buildStructuredData(version: string): string {
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SoftwareApplication',
        name: 'PickLoupe',
        applicationCategory: 'PhotographyApplication',
        operatingSystem: 'Web, Windows, macOS, Linux',
        softwareVersion: version,
        url: `${PWA_ORIGIN}/`,
        downloadUrl: 'https://github.com/codebyrpp/pickloupe/releases/latest',
        license: 'https://opensource.org/licenses/MIT',
        isAccessibleForFree: true,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        description: SEO_DESCRIPTION,
        screenshot: `${PWA_ORIGIN}/screenshots/desktop-viewer.webp`,
        featureList: [
          '100% local-first photo culling with zero cloud uploads',
          'Side-by-side comparison for up to 4 photos with synchronized zoom and pan',
          'Continuous 100% to 500% zoom with full-resolution background decoding',
          'QR-code phone remote for swipe triage and pinch-to-zoom mirroring',
          'EXIF burst detection and optional local DINOv2 smart visual grouping on desktop',
          'Companion RAW file pairing (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2)',
          'Non-destructive export via folder copy, ZIP archive, or TXT/CSV filename list',
        ],
      },
      {
        '@type': 'FAQPage',
        mainEntity: [
          {
            '@type': 'Question',
            name: 'Does PickLoupe upload my photos to the cloud?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'No. PickLoupe reads folders directly from your drive in the browser or desktop app. Your photos never leave your computer, and original folders remain untouched until you explicitly export.',
            },
          },
          {
            '@type': 'Question',
            name: 'How does the phone remote work without installing a mobile app?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Click Pair phone inside a shoot to display a QR code. Scan it with your phone camera to open the remote in Safari or Chrome. In the Web app it connects peer-to-peer over WebRTC; in the Desktop app it connects directly over your local Wi-Fi.',
            },
          },
          {
            '@type': 'Question',
            name: 'Which photo and RAW formats are supported?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'PickLoupe decodes JPEG, PNG, and WebP in all browsers, plus HEIC in the Desktop app and Safari. Companion RAW files (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2) are automatically paired with their JPEG counterparts and included when you export.',
            },
          },
          {
            '@type': 'Question',
            name: 'What is the difference between the Web app and the Desktop app?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'The Web app runs immediately in your browser with offline PWA support, side-by-side compare, EXIF burst grouping, WebRTC phone pairing, and copy/ZIP/list exports. The Desktop app for Windows, macOS, and Linux adds HEIC previews, direct Move exports, local Wi-Fi phone pairing, and optional local DINOv2 visual grouping.',
            },
          },
          {
            '@type': 'Question',
            name: 'Is PickLoupe free and open source?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Yes. PickLoupe is MIT-licensed, free to use with no account or subscription, and its full source code is available on GitHub.',
            },
          },
        ],
      },
    ],
  };
  return JSON.stringify(graph);
}

function pwaHeadAndRedirectsPlugin(): Plugin {
  return {
    name: 'pickloupe-pwa-head-and-redirects',
    transformIndexHtml(html) {
      const stripped = html
        .replace(/<link[^>]*href="https:\/\/fonts\.googleapis\.com[^"]*"[^>]*>\s*/gi, '')
        .replace(/<link[^>]*href="https:\/\/fonts\.gstatic\.com[^"]*"[^>]*>\s*/gi, '')
        .replace(/<title>.*?<\/title>/i, `<title>${SEO_TITLE}</title>`);

      const seoHeadTags = `    <meta name="description" content="${SEO_DESCRIPTION}" />
    <meta name="robots" content="index, follow" />
    <meta name="theme-color" content="#161513" />
    <link rel="canonical" href="${PWA_ORIGIN}/" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="PickLoupe" />
    <meta property="og:url" content="${PWA_ORIGIN}/" />
    <meta property="og:title" content="${SEO_TITLE}" />
    <meta property="og:description" content="${SEO_DESCRIPTION}" />
    <meta property="og:image" content="${PWA_ORIGIN}/screenshots/desktop-viewer.webp" />
    <meta property="og:image:alt" content="PickLoupe darkroom photo culling viewer showing a landscape photograph with Keep, Maybe, and Reject controls and bottom filmstrip" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${SEO_TITLE}" />
    <meta name="twitter:description" content="${SEO_DESCRIPTION}" />
    <meta name="twitter:image" content="${PWA_ORIGIN}/screenshots/desktop-viewer.webp" />
    <script type="application/ld+json">${buildStructuredData(webPkg.version)}</script>
  </head>`;

      const noscriptFallback = `<div id="root"></div>
    <noscript>
      <main style="max-width:720px;margin:48px auto;padding:0 24px;font-family:system-ui,sans-serif;color:#f2ede6;background:#161513;">
        <h1>PickLoupe — Local-First Photo Culling &amp; Side-by-Side Comparison</h1>
        <p>${SEO_DESCRIPTION}</p>
        <p>Enable JavaScript to open a local photo folder in your browser, or download the native desktop app for Windows, macOS, or Linux at <a href="https://github.com/codebyrpp/pickloupe/releases/latest" style="color:#e5a95c;">GitHub Releases</a>.</p>
      </main>
    </noscript>`;

      return stripped
        .replace('</head>', seoHeadTags)
        .replace('<div id="root"></div>', noscriptFallback);
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '_redirects',
        source: '/* /index.html 200\n',
      });
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *\nAllow: /\nDisallow: /remote\n\nSitemap: ${PWA_ORIGIN}/sitemap.xml\n`,
      });
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${PWA_ORIGIN}/</loc>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`,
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
                globPatterns: ['**/*.{js,css,html,svg,png,webp,ico,webmanifest}'],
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
