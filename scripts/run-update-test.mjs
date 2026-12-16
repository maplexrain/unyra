/**
 * Runs scripts/update.test.ts.
 *
 * This one writes a temp file before importing (not the data: URL trick used by the other
 * probes) because it reads electron-builder.yml via the yaml package, a CJS module with
 * dynamic requires like require(process) that break after esbuild converts to ESM
 * (Dynamic require of "process" is not supported). Writing a real file and marking it
 * external lets Node resolve dependencies normally; the stack also carries real paths, easier to debug.
 *
 * It lands in node_modules/.tmp/ (already present, covered by .gitignore) and is not deleted
 * after the run: on assertion failure the stack points back at it.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleAndImport } from './lib/bundle-import.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
// The test resolves electron-builder.yml / package.json / release/ from cwd (a data: URL
// import.meta.url cannot point back at the repo, so tests uniformly use cwd).
process.chdir(root)

const outDir = path.join(root, 'node_modules/.tmp')
const outFile = path.join(outDir, 'moji-update-test.mjs')
await bundleAndImport(path.join(root, 'scripts/update.test.ts'), { external: ['yaml'], file: outFile })
