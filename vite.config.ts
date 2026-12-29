import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    base: process.env.VITE_BASE_PATH || (mode === 'production' ? './' : '/'),
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'disable-vite-hmr-client-ws',
        apply: 'serve',
        transform(code, id) {
          if (id.replace(/\\/g, '/').includes('vite/dist/client/client.mjs')) {
            return code.replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR WebSocket disabled */'
            );
          }
          return null;
        },
      },
    ],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY || ''),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
      dedupe: [
        'react',
        'react-dom',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-router',
        'react-router-dom',
      ],
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-router-dom',
        '@tanstack/react-query',
        'lucide-react',
        'recharts',
        'clsx',
        'tailwind-merge',
        'date-fns',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
        'gsap',
        'gsap/ScrollTrigger',
        'lenis',
        'html2canvas',
        'html5-qrcode',
        'jspdf',
        'jspdf-autotable',
        'xlsx',
      ],
    },
    build: {
      target: 'es2020',
      chunkSizeWarningLimit: 550,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (
              id.includes('/react/') ||
              id.includes('/react-dom/') ||
              id.includes('/react-router') ||
              id.includes('/scheduler/') ||
              id.includes('/react-is/') ||
              id.includes('/@tanstack/react-query')
            ) {
              return 'vendor-react';
            }
            if (id.includes('/three/')) return 'vendor-three';
            if (id.includes('/gsap/') || id.includes('/lenis/')) return 'vendor-motion';
            if (id.includes('/@firebase/firestore') || id.includes('/firebase/firestore')) {
              return 'vendor-firestore';
            }
            if (id.includes('/firebase/') || id.includes('/@firebase/')) return 'vendor-firebase';
            if (id.includes('/jspdf/') || id.includes('/jspdf-autotable/')) return 'vendor-jspdf';
            if (id.includes('/html2canvas/')) return 'vendor-html2canvas';
            if (id.includes('/xlsx/')) return 'vendor-xlsx';
            if (id.includes('/recharts/') || id.includes('/d3-') || id.includes('/victory-vendor/')) {
              return 'vendor-charts';
            }
            if (id.includes('/html5-qrcode/')) return 'vendor-qr';
            if (id.includes('/lucide-react/')) return 'vendor-icons';
            if (id.includes('/date-fns/')) return 'vendor-dates';
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: false,
      ws: false,
      watch: null,
    },
  };
});
