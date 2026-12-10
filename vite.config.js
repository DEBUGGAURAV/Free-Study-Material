import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'hybrid-mpa-spa-router',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const rawUrl = req.url || '/';
          const pathname = rawUrl.split('?')[0];
          if (pathname.startsWith('/dist')) {
            res.writeHead(302, { Location: '/' });
            return res.end();
          }
          // Hybrid dev routing: '/' -> index.html, '/admin*' -> admin/index.html, other app routes -> app/index.html
          if (pathname === '/admin' || pathname.startsWith('/admin/')) {
            if (pathname !== '/admin/index.html' && !/\.[a-zA-Z0-9]+$/.test(pathname)) {
              req.url = '/admin/index.html';
            }
          } else if (
            pathname !== '/' &&
            pathname !== '/index.html' &&
            pathname !== '/app/' &&
            pathname !== '/app/index.html' &&
            !pathname.startsWith('/api/') &&
            !pathname.startsWith('/ws') &&
            !pathname.startsWith('/src/') &&
            !pathname.startsWith('/@') &&
            !pathname.startsWith('/node_modules/') &&
            !pathname.startsWith('/assets/') &&
            !/\.[a-zA-Z0-9]+$/.test(pathname)
          ) {
            req.url = '/app/index.html';
          }
          next();
        });
      },
    },
    {
      name: 'sw-precache-manifest',
      apply: 'build',
      generateBundle(_options, bundle) {
        const urls = new Set();
        const visited = new Set();
        const queue = [];

        // Seed with core student SPA entry + offline PDF reader chunks & worker (strictly exclude standalone /admin portal chunks!)
        for (const [fileName, item] of Object.entries(bundle)) {
          if (!fileName.startsWith('assets/')) continue;
          const lower = fileName.toLowerCase();
          if (lower.startsWith('assets/admin-') || lower.includes('adminmodal') || lower.includes('adminportal')) {
            continue;
          }
          const isSeed =
            item.isEntry ||
            lower.includes('previewmodal') ||
            lower.includes('virtualpdfreader') ||
            lower.includes('swipetorevise') ||
            lower.includes('studytinderswipedeck') ||
            lower.includes('vendor-react') ||
            lower.includes('vendor-icons') ||
            lower.includes('vendor-pdf') ||
            lower.includes('vendor-qrcode') ||
            lower.includes('vendor-minisearch') ||
            lower.includes('pdf.worker');
          if (isSeed) {
            queue.push(fileName);
          }
        }

        // Walk static imports + imported CSS/assets of every seeded chunk so offline reader never misses a shared chunk
        while (queue.length > 0) {
          const current = queue.shift();
          if (!current || visited.has(current)) continue;
          visited.add(current);
          const item = bundle[current];
          if (!item) continue;
          urls.add('/' + current.replace(/^\/+/, ''));
          if (item.type === 'chunk') {
            if (Array.isArray(item.imports)) {
              for (const imp of item.imports) {
                if (!visited.has(imp)) queue.push(imp);
              }
            }
            const meta = item.viteMetadata;
            if (meta) {
              if (meta.importedCss) {
                for (const cssFile of meta.importedCss) {
                  urls.add('/' + cssFile.replace(/^\/+/, ''));
                }
              }
              if (meta.importedAssets) {
                for (const assetFile of meta.importedAssets) {
                  if (assetFile.toLowerCase().includes('pdf.worker')) {
                    urls.add('/' + assetFile.replace(/^\/+/, ''));
                  }
                }
              }
            }
          }
        }

        this.emitFile({
          type: 'asset',
          fileName: 'sw-precache-manifest.json',
          source: JSON.stringify(
            {
              generatedAt: new Date().toISOString(),
              assets: Array.from(urls),
            },
            null,
            2
          ),
        });
      },
    },
  ],
  esbuild: {
    drop: process.env.NODE_ENV === 'production' ? ['debugger'] : [],
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    cssCodeSplit: true,
    minify: 'esbuild',
    sourcemap: false,
    target: 'es2020',
    chunkSizeWarningLimit: 2500,
    reportCompressedSize: false,
    rollupOptions: {
      input: {
        landing: path.resolve(__dirname, 'index.html'),
        app: path.resolve(__dirname, 'app/index.html'),
        admin: path.resolve(__dirname, 'admin/index.html'),
      },
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('react') || id.includes('react-dom') || id.includes('scheduler')) {
              return 'vendor-react';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('katex')) {
              return 'vendor-katex';
            }
            if (id.includes('elkjs')) {
              return 'vendor-elk';
            }
            if (id.includes('cytoscape') || id.includes('cose-bilkent')) {
              return 'vendor-cytoscape';
            }
            if (id.includes('d3')) {
              return 'vendor-d3';
            }
            if (id.includes('pdfjs-dist')) {
              return 'vendor-pdf';
            }
            if (id.includes('pdf-lib')) {
              return 'vendor-pdflib';
            }
            if (id.includes('yjs') || id.includes('y-webrtc')) {
              return 'vendor-yjs';
            }
            if (id.includes('tesseract.js')) {
              return 'vendor-tesseract';
            }
            if (id.includes('minisearch')) {
              return 'vendor-minisearch';
            }
            if (id.includes('qrcode')) {
              return 'vendor-qrcode';
            }
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    watch: {
      ignored: ['**/dist/**', '**/dist', '**/.git/**', '**/cache/**'],
    },
    proxy: {
      '/api': {
        target: process.env.VITE_BACKEND_URL || 'http://localhost:5000',
        changeOrigin: true,
        secure: false,
        configure: (proxy, _options) => {
          proxy.on('error', (err, _req, res) => {
            console.warn('[Vite Proxy Warning] Backend unreachable on port 5000:', err.message);
            if (res && !res.headersSent) {
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: false,
                message: 'Backend server is offline or unreachable on port 5000. Please ensure `npm start` is running in your terminal.'
              }));
            }
          });
        },
      },
      '/ws': {
        target: process.env.VITE_WS_URL || 'ws://localhost:5000',
        ws: true,
      },
    },
  },
})
