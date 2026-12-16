/**
 * Why this module exists: every probe under scripts must "bundle the TS entry to an ESM with
 * esbuild first, then import it to run". This bootstrap (the build config plus the data URL
 * line) was copied around several times before being extracted here.
 *
 * Each caller config differs, so the differences come in through options; no single caller
 * defaults are baked in:
 * - alias / plugins / external: passed by whoever needs them (the agent-ops ?raw / ?url
 *   plugins; the update probe keeps yaml external);
 * - logLevel: defaults to warning, still overridable — the one setting most often adjusted per call;
 * - tag: appended as a trailing comment so a different URL means a different module instance;
 * - file: write a real file and import by file URL (the update probe reads the CJS yaml package,
 *   which cannot run from a data URL).
 */
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const esbuild = require('esbuild')

/**
 * Bundle an entry and return the produced ESM source.
 *
 * entry is the entry file absolute path (each script assembles it against the repo root).
 * The shared parts are only bundle / write:false / format:esm / platform:node / target:node20
 * — those are the same across all five; nothing else is preset.
 */
export async function bundleEntry(entry, { alias, plugins, external, logLevel = 'warning' } = {}) {
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    ...(alias ? { alias } : {}),
    ...(plugins ? { plugins } : {}),
    ...(external ? { external } : {}),
    logLevel,
  })
  return result.outputFiles[0].text
}

/**
 * Import the bundled source.
 * Defaults to a data URL: no temp file is written, nothing stays on disk; passing file writes
 * to disk first and imports by file URL (used when Node must resolve dependencies itself).
 */
export function importBundled(code, { tag, file } = {}) {
  if (file) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, code, 'utf-8')
    return import(pathToFileURL(file).href)
  }
  const withTag = tag ? code + '\n//' + tag : code
  const body = dataUrlRequireShim() + '\n' + withTag
  return import('data:text/javascript;base64,' + Buffer.from(body).toString('base64'))
}

/**
 * A data URL module has no file path, so Node cannot resolve bare modules for it; likewise,
 * if a CJS dependency bundled into the data URL hits a dynamic require like require(util),
 * ESM throws "Dynamic require is not supported" by default. Here the repo root is attached to
 * globalThis as the require base so such dependencies resolve by normal Node rules.
 */
function dataUrlRequireShim() {
  const base = pathToFileURL(path.join(process.cwd(), 'package.json')).href
  return [
    'import { createRequire as __unyraCreateRequire } from "node:module";',
    `globalThis.require = __unyraCreateRequire(${JSON.stringify(base)});`,
  ].join('\n')
}

/** Bundle and import immediately: one-shot scripts that do not need to run the same bundle twice go this way. */
export async function bundleAndImport(entry, options = {}) {
  const code = await bundleEntry(entry, options)
  return importBundled(code, options)
}
