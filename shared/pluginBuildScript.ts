/**
 * The 'plugin-owned build script' the scaffold generates.
 *
 * This file is a template string written verbatim to `{plugin dir}/scripts/build.mjs` when a plugin
 * is created; `npm install && npm run build` inside the plugin directory is then all the author
 * needs, with no dependency on the app repository. The only dependency is esbuild (declared in the
 * generated package.json's devDependencies).
 */
export const PLUGIN_BUILD_SCRIPT = `#!/usr/bin/env node
/**
 * Plugin production build (bundled with the scaffold): compile → bundle → package.
 *
 *   npm install
 *   npm run build
 *
 * 1. Compile: transform .ts/.tsx/.jsx to CJS .js with esbuild transform
 * 2. Bundle: combine the compiled entry and all dependencies into one main.js
 * 3. Package: main.js + assets/ + cover.* + manifest.json into dist/<name>-<version>.uxt
 *
 * unyra / react / react jsx runtime are injected by the host and stay external.
 */
import { existsSync, readFileSync, readdirSync, mkdirSync, rmSync, statSync, writeFileSync, cpSync } from 'node:fs'
import { join, relative, resolve, dirname, basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.plugin-build', 'assets', 'scripts'])
const SKIP_FILES = new Set(['package.json', 'tsconfig.json', 'manifest.json', 'data.jsonl', 'enabled.json', 'unyra.d.ts'])
const CODE_RE = /\\.(ts|tsx|jsx)$/i
const COPY_RE = /\\.(js|mjs|cjs|json)$/i
const COVER_RE = /^cover\\.(png|jpg|jpeg|webp|svg)$/i

function fail(message) {
  console.error('\\n[plugin:build] ' + message + '\\n')
  process.exit(1)
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const stat = statSync(path)
    if (stat.isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(path, out)
    } else {
      out.push(path)
    }
  }
  return out
}

/** The packaging stage lists assets/ together; do not reuse the source-walk skip rules. */
function walkAll(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const stat = statSync(path)
    if (stat.isDirectory()) walkAll(path, out)
    else out.push(path)
  }
  return out
}

function compiledName(rel) {
  if (/\\.d\\.ts$/i.test(rel)) return rel
  return CODE_RE.test(rel) ? rel.replace(CODE_RE, '.js') : rel
}

/** The compile stage only transforms syntax and module format; it does not resolve dependencies; explicit .ts/.tsx/.jsx references become .js. */
async function compileOne(code, file) {
  const ext = extname(file).toLowerCase()
  const loader = ext === '.ts' ? 'ts' : 'tsx'
  let result
  try {
    result = await esbuild.transform(code, {
      loader,
      format: 'cjs',
      target: 'es2022',
      jsx: 'automatic',
      jsxImportSource: 'react',
      sourcefile: file,
    })
  } catch (err) {
    throw new Error(relative(ROOT, file) + ' compilation failed: ' + (err instanceof Error ? err.message : String(err)))
  }
  return result.code.replace(/(require\\(\\s*["'])([^"']+)\\.(?:tsx?|jsx)(["']\\s*\\))/g, '$1$2.js$3')
}

/** Minimal ZIP (store, no compression): UTF-8 filenames; enough for single-file plugin distribution. */
function makeZip(file, entries) {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  const crc32 = (buffer) => {
    let crc = 0xffffffff
    for (const byte of buffer) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8)
    return (crc ^ 0xffffffff) >>> 0
  }
  const now = new Date()
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)
  const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  const locals = []
  const centrals = []
  let offset = 0

  for (const entry of entries) {
    const name = entry.name.replace(/\\\\/g, '/').replace(/^\\/+/, '')
    const nameBuf = Buffer.from(name, 'utf8')
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data)
    const crc = crc32(raw)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(day, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(raw.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBuf, raw)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(time, 12)
    central.writeUInt16LE(day, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(raw.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBuf)

    offset += local.length + nameBuf.length + raw.length
  }

  const centralBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  writeFileSync(file, Buffer.concat([...locals, centralBuf, eocd]))
}

const manifestPath = join(ROOT, 'manifest.json')
if (!existsSync(manifestPath)) fail('Missing manifest.json: ' + manifestPath)
let manifest
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
} catch (err) {
  fail('Failed to parse manifest.json: ' + (err instanceof Error ? err.message : String(err)))
}
if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) fail('manifest.json must be an object')

const wantedMain = typeof manifest.main === 'string' ? manifest.main.replace(/\\\\/g, '/').replace(/^\\.\\//, '') : ''
const sourceFiles = walk(ROOT)
const entrySource = wantedMain
  ? sourceFiles.find((f) => relative(ROOT, f).replace(/\\\\/g, '/') === wantedMain)
  : ['main.tsx', 'main.ts', 'main.jsx', 'main.js'].map((name) => join(ROOT, name)).find((f) => existsSync(f))
if (!entrySource) fail('Entry point not found: manifest.main = ' + (manifest.main || '(not set)'))

const stage = join(ROOT, '.plugin-build')
const compiledDir = join(stage, 'compiled')
const packageDir = join(stage, 'package')
rmSync(stage, { recursive: true, force: true })
mkdirSync(compiledDir, { recursive: true })
mkdirSync(packageDir, { recursive: true })

console.log('[plugin:build] Plugin: ' + (manifest.name || basename(ROOT)) + ' ' + (manifest.version || ''))
console.log('[plugin:build] Directory: ' + ROOT)

// ---------- 1. Compile ----------
let compiledCount = 0
for (const file of sourceFiles) {
  const rel = relative(ROOT, file).replace(/\\\\/g, '/')
  if (SKIP_FILES.has(rel) || COVER_RE.test(rel) || /\\.d\\.ts$/i.test(rel)) continue
  if (!CODE_RE.test(file) && !COPY_RE.test(file)) continue
  const out = join(compiledDir, compiledName(rel))
  mkdirSync(dirname(out), { recursive: true })
  if (CODE_RE.test(file)) {
    writeFileSync(out, await compileOne(readFileSync(file, 'utf8'), file))
    compiledCount += 1
  } else {
    cpSync(file, out)
  }
}
console.log('[plugin:build] Compiled: ' + compiledCount + ' source files')

const compiledEntry = join(compiledDir, compiledName(relative(ROOT, entrySource).replace(/\\\\/g, '/')))
if (!existsSync(compiledEntry)) fail('Compiled entry not found: ' + compiledEntry)

// ---------- 2. Bundle ----------
const mainOut = join(packageDir, 'main.js')
try {
  await esbuild.build({
    entryPoints: [compiledEntry],
    outfile: mainOut,
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    charset: 'utf8',
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
    external: ['unyra', 'react', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
  })
} catch (err) {
  fail('Failed to bundle main.js: ' + (err instanceof Error ? err.message : String(err)))
}
console.log('[plugin:build] Built: main.js ' + (statSync(mainOut).size / 1024).toFixed(1) + ' KB')

// ---------- 3. Package ----------
writeFileSync(join(packageDir, 'manifest.json'), JSON.stringify({ ...manifest, main: 'main.js' }, null, 2) + '\\n')
const assetsDir = join(ROOT, 'assets')
if (existsSync(assetsDir) && statSync(assetsDir).isDirectory()) {
  cpSync(assetsDir, join(packageDir, 'assets'), { recursive: true })
}
for (const name of readdirSync(ROOT)) {
  if (!COVER_RE.test(name)) continue
  const path = join(ROOT, name)
  if (statSync(path).isFile()) cpSync(path, join(packageDir, name))
}

const distDir = join(ROOT, 'dist')
mkdirSync(distDir, { recursive: true })
const slug = String(manifest.name || basename(ROOT))
  .normalize('NFKD')
  .replace(/[^\\w.-]+/g, '-')
  .replace(/^-+|-+$/g, '') || basename(ROOT)
const outFile = join(distDir, slug + (manifest.version ? '-' + manifest.version : '') + '.uxt')

const entries = walkAll(packageDir).map((file) => ({
  name: relative(packageDir, file).replace(/\\\\/g, '/'),
  data: readFileSync(file),
}))
makeZip(outFile, entries)
console.log('[plugin:build] Packaged: ' + outFile)
console.log('[plugin:build] ' + entries.length + ' files, ' + (statSync(outFile).size / 1024).toFixed(1) + ' KB')

rmSync(stage, { recursive: true, force: true })
`
