/**
 * Electron-side esbuild compile: bundle main process and preload to CJS, output to dist-electron/.
 *
 * Why esbuild instead of tsc: the main process runs in Electron Node runtime and must be bundled
 * to a single CJS file; tsc only does type checking (see npm run typecheck).
 *
 * Also exports findTsFiles / cleanDist for reuse by dev.mjs.
 */

import { readdirSync, rmSync, copyFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Recursively collect .ts files under the directory. */
export function findTsFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...findTsFiles(full))
    else if (entry.name.endsWith('.ts')) out.push(full)
  }
  return out
}

/** Clear the output dir: prevent stale compiled results from deleted modules lingering. */
export function cleanDist(dir) {
  if (!existsSync(dir)) return
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      // Skip native helper executables and binaries (e.g. the running screenHelper.exe) to avoid Windows EPERM locks.
      if (entry.name.endsWith('.exe') || entry.name.endsWith('.dll') || entry.name.endsWith('.node')) {
        continue
      }
      try {
        rmSync(full, { recursive: true, force: true })
      } catch {
        // A single file may be held open by a transient read; ignore it, esbuild overwrites directly.
      }
    }
  } catch {
    // Fallback for dir-cleanup errors: cleanup must never interrupt the main build.
  }
}

/**
 * Release build (MOJI_RELEASE=1): minified, no sourcemap.
 *
 * Why this is off by default: the main-process stack must be readable (this repo forwards the
 * renderer console to the terminal and fills comments with "why", so issues can be checked on
 * the spot). Only the copy shipped to buyers needs to be "hard to read", and it should not carry
 * sourcemaps around anyway — see scripts/build-release.mjs.
 */
const isReleaseBuild = () => process.env.MOJI_RELEASE === '1'

/** Shared esbuild options: Node platform, CJS, keep electron external. */
export function baseBuildOptions(entryPoints, outdir) {
  const release = isReleaseBuild()
  return {
    entryPoints,
    outdir,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    // The output must be .cjs: package.json sets "type": "module",
    // if .js were emitted, Node/Electron would load it as ESM and the CJS module.exports would break outright.
    outExtension: { '.js': '.cjs' },
    external: ['electron'],
    minify: release,
    sourcemap: !release,
    logLevel: 'info',
  }
}

/**
 * Compile the main process and preload into dist-electron/.
 *
 * proxy.ts keeps a separate output: it is the whole implementation of the llm-proxy protocol,
 * so a standalone file enables on-demand use and lets "protocol forwarding" be verified alone.
 * storage.ts is not listed here — it has only one consumer, main.ts; listing it again would
 * bundle the dependency (yaml) once more, wasting a few hundred KB of duplicate output.
 */
export async function buildElectron(outdir = join(ROOT, 'dist-electron')) {
  const esbuild = await import('esbuild')
  cleanDist(outdir)
  await esbuild.build(
    baseBuildOptions(
      [
        join(ROOT, 'electron/main.ts'),
        join(ROOT, 'electron/preload.ts'),
        join(ROOT, 'electron/guestPreload.ts'),
        join(ROOT, 'electron/proxy.ts'),
      ],
      outdir,
    ),
  )

  // Windows-specific: carry the native fast-window probe and global-shortcut helper artifacts along.
  const csSrc = join(ROOT, 'electron/app/screenHelper.cs')
  const exeSrc = join(ROOT, 'electron/app/screenHelper.exe')
  const cscPath = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'
  if (process.platform === 'win32' && existsSync(csSrc) && existsSync(cscPath)) {
    if (!existsSync(exeSrc) || statSync(exeSrc).mtimeMs < statSync(csSrc).mtimeMs) {
      try {
        execFileSync(cscPath, ['/nologo', '/optimize+', '/target:winexe', '/r:System.Drawing.dll', `/out:${exeSrc}`, csSrc])
      } catch {
        // Ignore compile failure.
      }
    }
  }

  for (const name of ['screenHelper.exe', 'screenHelper.cs']) {
    const src = join(ROOT, 'electron/app', name)
    const dst = join(outdir, name)
    if (existsSync(src)) {
      try {
        copyFileSync(src, dst)
      } catch {
        // If the target is held by a running process and already exists, skipping the overwrite is allowed.
      }
    }
  }

  return outdir
}
