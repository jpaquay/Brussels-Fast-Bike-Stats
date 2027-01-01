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
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'X-DNS-Prefetch-Control': 'off',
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
          '**/*.{crt,pem,key}',
          '*.{p12,pfx,jks,keystore}',
          '**/*.{p12,pfx,jks,keystore}',
          '*.{log,bak,swp}',
          '**/*.{log,bak,swp}',
          '*.{sqlite,sqlite3,db}',
          '**/*.{sqlite,sqlite3,db}',
          '**/.git',
          '**/.git/**',
          '**/.github/**',
          '**/.firebase/**',
          '**/.gcloud/**',
          '**/.config/gcloud/**',
          '**/.aws/**',
          '**/.azure/**',
          '**/.terraform/**',
          '**/.ssh/**',
          '**/.kube/**',
          '**/.docker/**',
          '**/.gnupg/**',
          '**/.htpasswd',
          '**/.htaccess',
          '**/.envrc',
          '**/.pgpass',
          '**/.my.cnf',
          '**/.yarnrc*',
          '**/.pnpmrc',
          '**/.bunfig.toml',
          '**/pip.conf',
          '**/id_rsa*',
          '**/id_ed25519*',
          '**/id_ecdsa*',
          '**/id_dsa*',
          '**/.netrc',
          '**/.pypirc',
          '**/service-account*.json',
          '**/credentials.json',
          '**/application_default_credentials.json',
          '**/*.{tfstate,tfstate.backup}',
          '**/*.{tfvars,tfvars.json}',
          '**/docker-compose*.{yml,yaml}',
          '**/compose*.{yml,yaml}',
          '**/*.dockerfile',
          '**/firebase-debug.log*',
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
          '**/firestore.indexes.json',
          '**/storage.rules',
          '**/database.rules.json',
          'Dockerfile',
          '.dockerignore',
          'AGENTS.md',
          'CLAUDE.md',
          'GEMINI.md',
          '**/.gitconfig',
          '**/.git-credentials',
          '**/.config/gh/**',
          '**/.config/hub',
          '**/.config/firebase/**',
          '**/.vault-token',
          '**/.boto',
          '**/.s3cfg',
          '**/.rclone.conf',
          '**/.curlrc',
          '**/.wgetrc',
          '**/.oci/**',
          '**/.helm/**',
          '**/.gem/credentials',
          '**/.cargo/credentials*',
          '**/.composer/auth.json',
          '**/.m2/settings.xml',
          '**/.gradle/gradle.properties',
          '**/*.{ovpn,ppk,gpg,asc,der,csr,srl}',
          '**/*.{secret,secrets}',
          '**/serviceAccount*.json',
          '**/*-service-account*.json',
          '**/firebase-export-metadata.json',
          '**/Dockerfile*',
          '**/.dockerignore',
          '**/deploy.sh',
          '**/firebase.json',
          '**/.firebaserc',
          '**/firestore.rules',
          '**/server.{ts,mts,cts,js,mjs,cjs,cjs.map}',
          '**/dist-server/**',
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
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'X-DNS-Prefetch-Control': 'off',
      },
    },
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (typeof id !== 'string' || id.startsWith('\0')) return;
            const normalizedId = id.replace(/\\/g, '/').split(/[?#]/, 1)[0];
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
