#!/usr/bin/env node
/**
 * Plugin production build: compile → bundle → package.
 *
 *   npm run plugin:build -- <plugin dir>
 *
 * 1. Compile: transpile .ts/.tsx/.jsx to CJS .js with Sucrase (same transform as the host loader)
 * 2. Bundle: merge all modules into one main.js with esbuild from the compiled entry
 * 3. Package: write main.js + assets/ + cover.* + manifest.json into dist/<name>-<version>.uxt
 *
 * Host modules (unyra / react / react jsx runtime) stay external and are not bundled into main.js.
 */
import { existsSync, readFileSync, readdirSync, mkdirSync, rmSync, statSync, writeFileSync, cpSync } from 'node:fs'
import { join, relative, resolve, dirname, basename, extname } from 'node:path'
import { build } from 'esbuild'
import sucrase from 'sucrase'
import { writeZip } from './lib/zip.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.plugin-build', 'assets'])
const SKIP_FILES = new Set(['package.json', 'tsconfig.json', 'manifest.json', 'data.jsonl', 'enabled.json', 'unyra.d.ts'])
const CODE_RE = /\.(ts|tsx|jsx)$/i
const COPY_RE = /\.(js|mjs|cjs|json)$/i
const COVER_RE = /^cover\.(png|jpg|jpeg|webp|svg)$/i

function fail(message) {
  console.error(`\n[plugin:build] ${message}\n`)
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

/** The packaging stage must list assets/ too; it cannot reuse the source-walk skip rules. */
function walkAll(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const stat = statSync(path)
    if (stat.isDirectory()) walkAll(path, out)
    else out.push(path)
  }
  return out
}

/** Compile stage: syntax-only transform, no dependency resolution; explicit .ts/.tsx/.jsx references become .js. */
function compileOne(code, file) {
  const ext = extname(file).toLowerCase()
  const transforms = ext === '.js' || ext === '.mjs' || ext === '.cjs'
    ? ['jsx', 'imports']
    : ['typescript', 'jsx', 'imports']
  let result
  try {
    result = sucrase.transform(code, {
      transforms,
      jsxRuntime: 'automatic',
      jsxImportSource: 'react',
      production: true,
    }).code
  } catch (err) {
    throw new Error(`${relative(ROOT, file)} 编译失败：${err instanceof Error ? err.message : String(err)}`)
  }
  return result.replace(/(require\(\s*["'])([^"']+)\.(?:tsx?|jsx)(["']\s*\))/g, '$1$2.js$3')
}

function compiledName(rel) {
  if (/\.d\.ts$/i.test(rel)) return rel
  return CODE_RE.test(rel) ? rel.replace(CODE_RE, '.js') : rel
}

const arg = process.argv.slice(2).find((a) => !a.startsWith('-'))
if (!arg) fail('用法：npm run plugin:build -- <插件目录>')
const pluginRoot = resolve(arg)
if (!existsSync(pluginRoot) || !statSync(pluginRoot).isDirectory()) fail(`插件目录不存在：${pluginRoot}`)

const manifestPath = join(pluginRoot, 'manifest.json')
if (!existsSync(manifestPath)) fail(`缺少 manifest.json：${manifestPath}`)
let manifest
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
} catch (err) {
  fail(`manifest.json 解析失败：${err instanceof Error ? err.message : String(err)}`)
}
if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
  fail('manifest.json 必须是一个对象')
}

const wantedMain = typeof manifest.main === 'string' ? manifest.main.replace(/\\/g, '/').replace(/^\.\//, '') : ''
const sourceFiles = walk(pluginRoot)
const entrySource = wantedMain
  ? sourceFiles.find((f) => relative(pluginRoot, f).replace(/\\/g, '/') === wantedMain)
  : ['main.tsx', 'main.ts', 'main.jsx', 'main.js'].map((name) => join(pluginRoot, name)).find((f) => existsSync(f))
if (!entrySource) fail(`找不到入口：manifest.main = ${manifest.main ?? '(未设置)'}`)

const stage = join(pluginRoot, '.plugin-build')
const compiledDir = join(stage, 'compiled')
const packageDir = join(stage, 'package')
rmSync(stage, { recursive: true, force: true })
mkdirSync(compiledDir, { recursive: true })
mkdirSync(packageDir, { recursive: true })

console.log(`[plugin:build] 插件：${manifest.name ?? basename(pluginRoot)} ${manifest.version ?? ''}`)
console.log(`[plugin:build] 目录：${pluginRoot}`)

// ---------- 1. Compile ----------
let compiledCount = 0
for (const file of sourceFiles) {
  const rel = relative(pluginRoot, file).replace(/\\/g, '/')
  if (SKIP_FILES.has(rel) || COVER_RE.test(rel) || /\.d\.ts$/i.test(rel)) continue
  if (!CODE_RE.test(file) && !COPY_RE.test(file)) continue
  const out = join(compiledDir, compiledName(rel))
  mkdirSync(dirname(out), { recursive: true })
  if (CODE_RE.test(file)) {
    writeFileSync(out, compileOne(readFileSync(file, 'utf8'), file))
    compiledCount += 1
  } else {
    cpSync(file, out)
  }
}
console.log(`[plugin:build] 编译完成：${compiledCount} 个源码文件 → ${relative(pluginRoot, compiledDir)}`)

const compiledEntry = join(compiledDir, compiledName(relative(pluginRoot, entrySource).replace(/\\/g, '/')))
if (!existsSync(compiledEntry)) fail(`编译后的入口不存在：${compiledEntry}`)

// ---------- 2. Bundle ----------
const mainOut = join(packageDir, 'main.js')
try {
  await build({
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
  fail(`合并 main.js 失败：${err instanceof Error ? err.message : String(err)}`)
}
console.log(`[plugin:build] 构建完成：main.js ${(statSync(mainOut).size / 1024).toFixed(1)} KB`)

// ---------- 3. Package ----------
const outManifest = { ...manifest, main: 'main.js' }
writeFileSync(join(packageDir, 'manifest.json'), `${JSON.stringify(outManifest, null, 2)}\n`)

const assetsDir = join(pluginRoot, 'assets')
if (existsSync(assetsDir) && statSync(assetsDir).isDirectory()) {
  cpSync(assetsDir, join(packageDir, 'assets'), { recursive: true })
}

for (const name of readdirSync(pluginRoot)) {
  if (!COVER_RE.test(name)) continue
  const path = join(pluginRoot, name)
  if (statSync(path).isFile()) cpSync(path, join(packageDir, name))
}

const distDir = join(pluginRoot, 'dist')
mkdirSync(distDir, { recursive: true })
const slug = String(manifest.name ?? basename(pluginRoot))
  .normalize('NFKD')
  .replace(/[^\w.-]+/g, '-')
  .replace(/^-+|-+$/g, '') || basename(pluginRoot)
const outFile = join(distDir, `${slug}${manifest.version ? `-${manifest.version}` : ''}.uxt`)

const entries = walkAll(packageDir).map((file) => ({
  name: relative(packageDir, file).replace(/\\/g, '/'),
  data: readFileSync(file),
}))
writeZip(outFile, entries)
const size = statSync(outFile).size
console.log(`[plugin:build] 打包完成：${outFile}`)
console.log(`[plugin:build] 共 ${entries.length} 个文件，${(size / 1024).toFixed(1)} KB`)

rmSync(stage, { recursive: true, force: true })
