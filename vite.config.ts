import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      cors: false,
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Permitted-Cross-Domain-Policies': 'none',
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      fs: {
        strict: true,
        deny: [
          '.env',
          '.env.*',
          '**/.env',
          '**/.env.*',
          '**/*.env',
          '.npmrc',
          '**/.npmrc',
          '*.{crt,pem,key}',
          '*.{p12,pfx,jks,keystore}',
          '*.{log,bak,swp}',
          '*.{sqlite,sqlite3,db}',
          '**/.git',
          '**/.git/**',
          '**/.github/**',
          '**/.firebase/**',
          '**/.gcloud/**',
          '**/.aws/**',
          '**/.ssh/**',
          '**/.kube/**',
          '**/.docker/**',
          '**/.gnupg/**',
          '**/.htpasswd',
          '**/.htaccess',
          '**/id_rsa*',
          '**/id_ed25519*',
          '**/id_ecdsa*',
          '**/id_dsa*',
          '**/.netrc',
          '**/.pypirc',
          '**/service-account*.json',
          '**/credentials.json',
          '**/*.{tfstate,tfstate.backup}',
          '**/*.map',
          '**/*.tsbuildinfo',
          'tests/**',
          'docs/**',
          'server.ts',
          'server.mts',
          'server.cts',
          'server.js',
          'server.mjs',
          'server.cjs',
          'server.cjs.map',
          'dist-server/**',
          'data/cache/**',
          'data/history/**',
          'data/snapshots/**',
          'scripts/**',
          '.firebaserc',
          'firebase.json',
          'deploy.sh',
          'firestore.rules',
          'Dockerfile',
          '.dockerignore',
          'AGENTS.md',
          'CLAUDE.md',
          'GEMINI.md',
        ],
      },
    },
    preview: {
      cors: false,
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Permitted-Cross-Domain-Policies': 'none',
      },
    },
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (typeof id !== 'string') return;
            const normalizedId = id.replace(/\\/g, '/');
            if (!normalizedId.includes('/node_modules/')) return;
            if (
              normalizedId.includes('/node_modules/react/') ||
              normalizedId.includes('/node_modules/react-dom/') ||
              normalizedId.includes('/node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            if (
              normalizedId.includes('/node_modules/leaflet/') ||
              normalizedId.includes('/node_modules/react-leaflet/')
            ) {
              return 'vendor-maps';
            }
            if (
              normalizedId.includes('/node_modules/recharts/') ||
              normalizedId.includes('/node_modules/d3-') ||
              normalizedId.includes('/node_modules/victory-vendor/')
            ) {
              return 'vendor-charts';
            }
            if (
              normalizedId.includes('/node_modules/react-markdown/') ||
              normalizedId.includes('/node_modules/remark') ||
              normalizedId.includes('/node_modules/rehype') ||
              normalizedId.includes('/node_modules/mdast') ||
              normalizedId.includes('/node_modules/micromark') ||
              normalizedId.includes('/node_modules/unist') ||
              normalizedId.includes('/node_modules/unified/') ||
              normalizedId.includes('/node_modules/vfile') ||
              normalizedId.includes('/node_modules/hast')
            ) {
              return 'vendor-markdown';
            }
            if (
              normalizedId.includes('/node_modules/motion/') ||
              normalizedId.includes('/node_modules/framer-motion/')
            ) {
              return 'vendor-motion';
            }
          },
        },
      },
    },
  };
});
