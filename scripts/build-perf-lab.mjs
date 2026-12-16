/**
 * Bundles perf-lab/tab-switch-lab.src.jsx into a single-file HTML.
 *
 * Why single-file: this machine is used to toggle tabs and compare numbers repeatedly;
 * asking the user to run a build, start a dev server, then pick a URL is too much friction.
 * A self-contained .html works on double-click and is easy to hand to others for repro.
 *
 * Built with esbuild (vite already bundles it, no new dependency):
 *   bundle                  pull in react / react-dom together
 *   jsx: automatic          JSX runtime matching the project
 *   NODE_ENV=development    match the app live build (that log was recorded from a dev build)
 *
 * Usage: node scripts/build-perf-lab.mjs [--prod]
 *   --prod  switches to production React — use it to measure how expensive the DEV build itself is.
 */

import { readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { build } from 'esbuild'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Build once and return the absolute path of the produced file.
 * Exported as a function so check-perf-lab.mjs can call it directly — spawning another node
 * from node in this local sandbox hits EBUSY, so the self-check script cannot shell out to build.
 */
export async function buildPerfLab({ prod = false } = {}) {
  const result = await build({
    entryPoints: [join(root, 'perf-lab/tab-switch-lab.src.jsx')],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    jsx: 'automatic',
    minify: false,
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': prod ? '"production"' : '"development"' },
    logLevel: 'warning',
  })

  const js = result.outputFiles[0].text
  const shell = readFileSync(join(root, 'perf-lab/shell.html'), 'utf8')
  const out = shell.replace('/*BUNDLE*/', () => js.replace(/<\/script>/gi, '<\\/script>'))

  const target = join(root, prod ? 'perf-lab/tab-switch-lab.prod.html' : 'perf-lab/tab-switch-lab.html')
  writeFileSync(target, out)
  return { target, size: out.length, prod }
}

/** Runs only when invoked directly via `node scripts/build-perf-lab.mjs`, not when imported. */
function invokedDirectly() {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (invokedDirectly()) {
  const { target, size, prod } = await buildPerfLab({ prod: process.argv.includes('--prod') })
  console.log(
    `已生成 ${resolve(target).replace(root, '.')}  (${(size / 1024).toFixed(0)} KB, React ${prod ? 'production' : 'development'})`,
  )
}
