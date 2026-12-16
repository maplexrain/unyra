import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

// The version number has a single source of truth in package.json: it is injected as a build-time constant, and the About page in the UI displays it.
// No import: that would pull the whole package.json (including the dependency list) into the renderer bundle.
const version = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as { version: string }).version

/*
 * Build-time override for the announcement URL (`VITE_NOTICE_URL=... npm run build`).
 *
 * The default URL is not here — it lives in src/lib/noticeConfig.ts (single source of truth); this layer only passes the env
 * var through as-is: the renderer cannot read env vars (it runs in the browser), so injection is the only way.
 * Same scheme as __APP_VERSION__: replaced with a literal at build time, zero cost at runtime.
 */
const noticeUrlEnv = (process.env.VITE_NOTICE_URL ?? '').trim()

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __NOTICE_URL_ENV__: JSON.stringify(noticeUrlEnv),
  },
  // The production build is loaded by Electron over file://, so assets must use relative paths:
  // the default base '/' resolves to the filesystem root under file://, breaking all JS/CSS with 404s → blank screen.
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    // Electron loads dist/index.html straight from disk, so the absolute paths in modulepreload
    // are unnecessary (they hit the same file:// pitfall); disabling it keeps things simple.
    modulePreload: false,
  },
  optimizeDeps: {
    // function-plot is dynamically imported only at render time (see src/lib/plot.ts).
    // Listing it explicitly here ensures it is pre-bundled when the dev server starts,
    // so first use won't discover the dependency too late and trigger a re-pre-bundle,
    // which would briefly break the dynamic import on the page at that moment.
    include: ['function-plot'],
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3800',
        changeOrigin: true,
      },
    },
    watch: {
      /**
       * Ignore temporary files left behind by editors' atomic saves.
       *
       * JetBrains IDEs create `.settings.ts.19720.<uuid>.tmpdir/settings.ts.tmp` next to the source
       * file, then rename it into place. Such a directory lives only a few milliseconds; if chokidar
       * watches it at that moment, Windows returns EBUSY; Vite surfaces it as the FSWatcher 'error'
       * event, and an unhandled one takes down the whole dev process. (scripts/dev.mjs has another fallback; here we refuse to watch them at the source.)
       *
       * Use a function rather than a glob: chokidar versions disagree on glob support, while a function always works.
       * These paths should never trigger HMR anyway.
       */
      ignored: (p: string): boolean =>
        /\.tmpdir([\\/]|$)|\.tmp$|\.swp$|\.swx$|~$|[\\/]\.#/.test(p),
    },
  },
})
