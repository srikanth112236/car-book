import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget =
    env.VITE_PROXY_TARGET ||
    String(env.VITE_API_URL || '').replace(/\/api\/v1\/?$/, '') ||
    'http://localhost:4100';

  return {
    plugins: [react()],
    resolve: {
      alias: { '@': path.resolve(__dirname, 'src') },
    },
    server: {
      port: 5173,
      proxy: {
        '/socket.io': {
          target: apiTarget,
          ws: true,
          changeOrigin: true,
        },
        '/api': {
          target: apiTarget,
          changeOrigin: true,
        },
        '/uploads': {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
    preview: { port: 5173 },
    build: {
      chunkSizeWarningLimit: 800,
      manifest: true,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            const path = id.replace(/\\/g, '/');
            // Heavy libraries get their own cacheable chunk. Everything else
            // stays with its first importer so page-only code is not pulled
            // into an eagerly loaded entry/vendor chunk.
            if (/recharts|d3-|victory-vendor/.test(path)) return 'charts';
            if (path.includes('/framer-motion/')) return 'motion';
            if (/html2pdf|jspdf|html2canvas/.test(path)) return 'pdf';
            if (/react-markdown|remark-|micromark|mdast|hast-|unist-|unified/.test(path)) return 'markdown';
            if (path.includes('/@tanstack/')) return 'query';
            if (path.includes('/lucide-react/')) return 'icons';
            if (path.includes('/socket.io')) return 'socket';
            if (path.includes('/react-router')) return 'router';
            if (/\/node_modules\/(react|react-dom|scheduler)\//.test(path)) return 'react';
            return undefined;
          },
        },
      },
    },
  };
});
