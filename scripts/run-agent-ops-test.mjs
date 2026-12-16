/**
 * Runs scripts/agent-ops.test.ts: bundle to an ESM with esbuild first (handling ?raw imports
 * along the way), then import directly via data URL — no temp file, nothing left on disk.
 */
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { bundleAndImport } from './lib/bundle-import.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

/**
 * ?raw import: file contents are exported as a string default (same behavior as vite).
 * Relative paths resolve against resolveDir; bare module names (e.g.
 * pdfjs-dist/build/pdf.worker.min.mjs?raw) follow Node resolution to the real file.
 */
const rawPlugin = {
  name: 'raw',
  setup(build) {
    const nodeResolve = createRequire(path.join(root, 'package.json'))
    build.onResolve({ filter: /\?raw$/ }, (args) => {
      const target = args.path.replace(/\?raw$/, '')
      if (target.startsWith('./') || target.startsWith('../')) {
        return { path: path.resolve(args.resolveDir, target), namespace: 'raw' }
      }
      return { path: nodeResolve.resolve(target), namespace: 'raw' }
    })
    build.onLoad({ filter: /.*/, namespace: 'raw' }, async (args) => ({
      contents: 'export default ' + JSON.stringify(await fs.promises.readFile(args.path, 'utf8')),
      loader: 'js',
    }))
  },
}

/**
 * ?url import: vite turns it into "the bundled asset URL" (a dev server URL in dev, assets/…
 * after bundling). The Node probe has no asset server and nobody fetches it — the probe only
 * needs the code to build, so an empty string is returned, also avoiding bundling the 500 KB wasm.
 * Currently used by src/syntax/GrammarRegistry.ts (oniguruma wasm).
 */
const urlPlugin = {
  name: 'asset-url',
  setup(build) {
    build.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: 'asset-url' }))
    build.onLoad({ filter: /.*/, namespace: 'asset-url' }, () => ({ contents: 'export default ""', loader: 'js' }))
  },
}

/**
 * Keep pdfjs-dist external: the probe api.see is a stub (the roster check only asks whether
 * the api exists), so the pdf branch never actually runs. Bundling it would drag the 1.5 MB
 * pdf.js into every probe startup for nothing; an unresolved dynamic import left external in a
 * data URL module has no side effect.
 */
await bundleAndImport(path.join(root, 'scripts/agent-ops.test.ts'), {
  plugins: [rawPlugin, urlPlugin],
  external: ['pdfjs-dist'],
})
