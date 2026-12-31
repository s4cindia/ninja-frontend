import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';

// Detect environment
const isReplit = process.env.REPL_ID !== undefined;

// deploy-frontend-{staging,production}.yml never stamp the built bundle
// with the commit they deployed, and the only record is each workflow's
// own run history (no commit-to-live-bundle mapping otherwise exists) --
// this writes a fetchable dist/version.json so "what's live right now"
// is answerable from the deployed site itself. GITHUB_SHA is set by
// every GitHub Actions job automatically; falls back to the local HEAD
// commit for `npm run build` outside CI.
function resolveCommitSha() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync('git rev-parse HEAD').toString().trim();
  } catch {
    return 'unknown';
  }
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'version-stamp',
      apply: 'build',
      closeBundle() {
        writeFileSync(
          resolvePath(fileURLToPath(new URL('.', import.meta.url)), 'dist', 'version.json'),
          JSON.stringify({ commit: resolveCommitSha(), builtAt: new Date().toISOString() }, null, 2)
        );
      },
    },
    {
      name: 'csp-headers',
      configureServer(server) {
        server.middlewares.use((_req, res, next) => {
          res.setHeader(
            'Content-Security-Policy',
            "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' http://localhost:8080 https://localhost:8080; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com http://localhost:8080 https://localhost:8080; img-src 'self' data: blob: https: http://localhost:8080 https://localhost:8080; font-src 'self' data: https://fonts.gstatic.com http://localhost:8080 https://localhost:8080; connect-src 'self' ws: wss: http: https:; frame-src 'self' http://localhost:8080 https://localhost:8080; object-src 'none';"
          );
          next();
        });
      },
      configurePreviewServer(server) {
        server.middlewares.use((_req, res, next) => {
          res.setHeader(
            'Content-Security-Policy',
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' https:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none';"
          );
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('X-Frame-Options', 'DENY');
          res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
          next();
        });
      },
    },
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5000, // Frontend on port 5000 (backend uses 3002)
    host: '0.0.0.0',
    allowedHosts: true,
    hmr: isReplit ? {
      clientPort: 443,
    } : undefined,
    watch: {
      // WSL2 on /mnt/c/ doesn't support inotify — use polling for HMR
      usePolling: true,
      interval: 1000,
    },
    proxy: {
      '/api/v1': {
        target: process.env.VITE_BACKEND_URL || 'http://localhost:3002',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 5000,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
