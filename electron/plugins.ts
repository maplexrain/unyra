/**
 * Plugin directory (`{root}/plugins/`): directory scan, entry delivery, cover, enable list, and plugin
 * data.
 *
 * Since 2026-12 a plugin is one directory whose name is its uuid:
 *   plugins/{uuid}/
 *     manifest.json          display info (name / version / description / author / apiVersion / permissions)
 *     main.{js|jsx|ts|tsx}   plugin entry (compiled and executed in the renderer)
 *     src/ and other subdirs  the plugin's own modules (entry + module source delivered together)
 *     unyra.d.ts             unyra module type declarations (rebuildable from the settings page)
 *     cover.{png|jpg|jpeg|webp|svg}
 *     assets/                plugin static assets (served read-only via the unyra-plugin: protocol)
 *     data.jsonl             plugin private data (one JSON value per line)
 *     kv.json                plugin small KV store (read/written by pluginExtras)
 *
 * Why in the main process: plugins are code. Directory layout, enable state, and data files belong to
 * the app; the renderer can here only "list / read entry / toggle / read-write data.jsonl / open
 * directory". Actual execution is in the renderer (see src/lib/plugins.ts); the main process only
 * delivers the source safely.
 *
 * Only uuid directories and fixed entry names are accepted: `..`, drive letters, and arbitrary nested
 * paths are all rejected — this channel should touch only one level of uuid directories under plugins/.
 */
import { rpcMain } from './rpc/main'
import { session, shell, webContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { t } from './i18n'
import { currentRoot } from './storage'
import { scaffoldPluginFiles, UNYRA_DTS } from '../shared/pluginScaffold'
import { pluginWebPartition } from '../shared/pluginWebview'
import { readUxt, type UxtPackage } from './uxt'
import { parseManifest } from '../shared/pluginManifest'

import type {
  PluginCreateResult,
  PluginDataResult,
  PluginDeleteResult,
  PluginEntry,
  PluginEnvironment,
  PluginEnvironmentResult,
  PluginInstallResult,
  PluginListResult,
  PluginManifest,
  PluginScript,
  PluginScriptRunResult,
  PluginSourceFile,
  PluginSourceResult,
  PluginWebViewCookie,
  PluginWebViewCookiesResult,
  PluginWriteTypesResult,
} from '../shared/ipc'

export type { PluginDataResult, PluginEntry, PluginListResult, PluginManifest, PluginSourceResult }

/** Plugin directory name under the data root */
export const PLUGINS_DIR = 'plugins'
/** Enable-list filename (kept in the plugin directory, traveling with the data directory) */
const ENABLED_FILE = 'enabled.json'
/** Entry source cap: not a security boundary, just a guardrail (makes it clear on the spot when a wrong whole package is dragged here) */
const MAX_PLUGIN_BYTES = 2 * 1024 * 1024
/** Per-module cap */
const MAX_MODULE_BYTES = 512 * 1024
/** Total source size and file count delivered to the renderer in one batch */
const MAX_SOURCE_TOTAL = 6 * 1024 * 1024
const MAX_SOURCE_FILES = 300
/** Cover cap: converted to a data URL in the list; too large slows the settings page and top bar */
const MAX_COVER_BYTES = 1.5 * 1024 * 1024
/** data.jsonl cap */
const MAX_DATA_BYTES = 8 * 1024 * 1024

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAIN_RE = /^main\.(js|jsx|ts|tsx)$/i
const MAIN_PRIORITY = ['main.tsx', 'main.ts', 'main.jsx', 'main.js']
const COVER_RE = /^cover\.(png|jpg|jpeg|webp|svg)$/i
/** Files importable by the module loader; .d.ts is editor-facing only and does not enter the runtime */
const SOURCE_RE = /\.(js|jsx|ts|tsx|mjs|cjs|json)$/i
const SKIP_FILES = new Set(['manifest.json', 'data.jsonl', 'kv.json', 'enabled.json', 'package.json', 'tsconfig.json', 'README.md'])

/** Permissions allowed in the manifest; the real allowlist is in shared/pluginManifest.ts (same table as shared). */

type Result = { ok: true } | { ok: false; error: string }

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const isMissing = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT'

/** Absolute path of a plugin directory */
export const pluginsDir = (): string => path.join(currentRoot(), PLUGINS_DIR)

/** Plugin id (uuid) → absolute directory; null if invalid. Also used by the unyra-plugin: asset protocol for boundary validation. */
export function pluginDirOf(id: unknown): string | null {
  if (typeof id !== 'string') return null
  const name = id.trim()
  if (!UUID_RE.test(name)) return null
  const base = path.resolve(pluginsDir())
  const full = path.resolve(base, name)
  return path.dirname(full) === base ? full : null
}

/** A fixed filename inside a plugin directory → absolute path. */
function pluginFileOf(id: unknown, fileName: string): string | null {
  const dir = pluginDirOf(id)
  if (!dir) return null
  const full = path.resolve(dir, fileName)
  return path.dirname(full) === dir ? full : null
}

async function ensureDir(): Promise<string> {
  const dir = pluginsDir()
  await fsp.mkdir(dir, { recursive: true })
  return dir
}

/* ---------- Enable list ---------- */

async function readEnabled(): Promise<string[]> {
  try {
    const raw = JSON.parse(await fsp.readFile(path.join(pluginsDir(), ENABLED_FILE), 'utf-8')) as {
      enabled?: unknown
    }
    return Array.isArray(raw?.enabled)
      ? raw.enabled.filter((id): id is string => typeof id === 'string' && UUID_RE.test(id))
      : []
  } catch {
    // First run, hand-edited broken, or still the old "single-file plugin" list: treat none as enabled
    return []
  }
}

async function writeEnabled(list: string[]): Promise<Result> {
  try {
    await ensureDir()
    const data = { version: 2, enabled: [...new Set(list)].sort() }
    await fsp.writeFile(path.join(pluginsDir(), ENABLED_FILE), JSON.stringify(data, null, 2), 'utf-8')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/* ---------- Directory scan ---------- */

async function readManifest(dir: string): Promise<PluginManifest> {
  try {
    return parseManifest(JSON.parse(await fsp.readFile(path.join(dir, 'manifest.json'), 'utf-8')))
  } catch {
    return {}
  }
}

/** Find the entry in the plugin directory: manifest.main first, otherwise main.tsx → ts → jsx → js. */
function pickMain(names: string[], manifest: PluginManifest): { main: string | null; error?: string } {
  if (manifest.main) {
    const wanted = manifest.main.trim()
    if (!MAIN_RE.test(wanted) || !names.includes(wanted)) {
      return { main: null, error: t('manifest.main must point to an existing main.js / jsx / ts / tsx in the folder') }
    }
    return { main: wanted }
  }
  const main = MAIN_PRIORITY.find((name) => names.includes(name)) ?? null
  return main ? { main } : { main: null, error: t('The plugin folder has no main.js / jsx / ts / tsx entry') }
}

function coverMime(name: string): string {
  const ext = path.extname(name).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  return 'image/svg+xml'
}

async function readCover(dir: string, names: string[]): Promise<string | undefined> {
  const name = names.find((n) => COVER_RE.test(n))
  if (!name) return undefined
  try {
    const full = path.join(dir, name)
    const stat = await fsp.stat(full)
    if (!stat.isFile() || stat.size > MAX_COVER_BYTES) return undefined
    const bytes = await fsp.readFile(full)
    return `data:${coverMime(name)};base64,${bytes.toString('base64')}`
  } catch {
    return undefined
  }
}

async function entryOf(id: string, enabled: Set<string>): Promise<PluginEntry | null> {
  const dir = pluginDirOf(id)
  if (!dir) return null
  let names: string[]
  try {
    names = (await fsp.readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => e.name)
  } catch {
    return null
  }
  const manifest = await readManifest(dir)
  const picked = pickMain(names, manifest)
  const main = picked.main
  const stat = main ? await fsp.stat(path.join(dir, main)).catch(() => null) : null
  const cover = await readCover(dir, names)
  const displayName = manifest.name ?? id
  return {
    id,
    dir,
    manifest,
    name: displayName,
    ...(manifest.version ? { version: manifest.version } : {}),
    ...(manifest.description ? { description: manifest.description } : {}),
    ...(manifest.author ? { author: manifest.author } : {}),
    main,
    ...(manifest.apiVersion ? { apiVersion: manifest.apiVersion } : {}),
    permissions: manifest.permissions ?? [],
    ...(cover ? { cover } : {}),
    bytes: stat?.size ?? 0,
    mtime: stat?.mtimeMs ?? 0,
    enabled: enabled.has(id),
    ...(picked.error ? { error: picked.error } : {}),
  }
}

/** List all uuid directories under plugins/. */
async function listPlugins(): Promise<PluginListResult> {
  let dir: string
  try {
    dir = await ensureDir()
  } catch (err) {
    return { ok: false, error: t('Couldn\'t create the plugins directory: {0}', errText(err)) }
  }
  try {
    const ids = (await fsp.readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && UUID_RE.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b))
    const enabled = new Set(await readEnabled())
    const entries: PluginEntry[] = []
    for (const id of ids) {
      const entry = await entryOf(id, enabled)
      if (entry) entries.push(entry)
    }
    return { ok: true, dir, entries }
  } catch (err) {
    return { ok: false, error: t('Couldn\'t read the plugins directory: {0}', errText(err)) }
  }
}

/* ---------- Entry and module source ---------- */

const isSourceName = (name: string): boolean =>
  SOURCE_RE.test(name) && !name.endsWith('.d.ts') && !SKIP_FILES.has(name) && !COVER_RE.test(name)

/**
 * Recursively collect source in the plugin directory: entry + .ts/.tsx/.js/.jsx/.json in src/ and any
 * other subdirectories. assets/, hidden directories, and node_modules are excluded — they are
 * assets/dependencies, not modules to compile.
 */
async function collectSources(
  dir: string,
  main: string,
  entryContent: string,
): Promise<{ ok: true; files: PluginSourceFile[] } | { ok: false; error: string }> {
  const files: PluginSourceFile[] = [{ path: main, content: entryContent }]
  let total = Buffer.byteLength(entryContent, 'utf-8')

  const walk = async (relDir: string): Promise<string | null> => {
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fsp.readdir(path.join(dir, relDir), { withFileTypes: true })
    } catch (err) {
      if (isMissing(err)) return null
      return t('Couldn\'t read the plugins directory: {0}', errText(err))
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const item of entries) {
      if (item.isSymbolicLink()) continue
      const rel = relDir ? relDir + '/' + item.name : item.name
      if (item.isDirectory()) {
        if (item.name === 'assets' || item.name === 'node_modules' || item.name.startsWith('.')) continue
        const err = await walk(rel)
        if (err) return err
        continue
      }
      if (!item.isFile()) continue
      if (rel === main) continue
      if (relDir === '' && SKIP_FILES.has(item.name)) continue
      if (!isSourceName(item.name)) continue
      if (files.length >= MAX_SOURCE_FILES) return t('Too many plugin source files (limit {0})', MAX_SOURCE_FILES)
      const full = path.join(dir, rel)
      const stat = await fsp.stat(full).catch(() => null)
      if (!stat || !stat.isFile()) continue
      if (stat.size > MAX_MODULE_BYTES) {
        return t('Plugin module "{0}" is too large (limit {1} KB)', rel, MAX_MODULE_BYTES / 1024)
      }
      total += stat.size
      if (total > MAX_SOURCE_TOTAL) return t('Plugin sources are too large in total (limit {0} MB)', MAX_SOURCE_TOTAL / 1024 / 1024)
      files.push({ path: rel, content: await fsp.readFile(full, 'utf-8') })
    }
    return null
  }

  const err = await walk('')
  if (err) return { ok: false, error: err }
  return { ok: true, files }
}

async function readPluginSource(id: unknown): Promise<PluginSourceResult> {
  const dir = pluginDirOf(id)
  if (!dir) return { ok: false, error: t('Invalid plugin id (it must be a uuid folder name)') }
  const manifest = await readManifest(dir)
  let names: string[] = []
  try {
    names = (await fsp.readdir(dir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name)
  } catch (err) {
    if (isMissing(err)) return { ok: false, error: t('The plugin folder is gone') }
    return { ok: false, error: t('Couldn\'t read the plugins directory: {0}', errText(err)) }
  }
  const picked = pickMain(names, manifest)
  if (!picked.main) return { ok: false, error: picked.error ?? t('Invalid plugin entry') }
  const full = path.join(dir, picked.main)
  try {
    const stat = await fsp.stat(full)
    if (!stat.isFile()) return { ok: false, error: t('The plugin entry is not a file') }
    if (stat.size > MAX_PLUGIN_BYTES) {
      return { ok: false, error: t('The plugin entry is too large ({0} KB; the limit is {1} KB)', Math.round(stat.size / 1024), MAX_PLUGIN_BYTES / 1024) }
    }
    const content = await fsp.readFile(full, 'utf-8')
    const collected = await collectSources(dir, picked.main, content)
    if (!collected.ok) return collected
    return { ok: true, content, files: collected.files }
  } catch (err) {
    if (isMissing(err)) return { ok: false, error: t('The plugin entry is gone') }
    return { ok: false, error: t('Couldn\'t read the plugin entry: {0}', errText(err)) }
  }
}

/* ---------- Scaffold and type declarations ---------- */

function pluginDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return t('New plugin')
  const name = raw.replace(/[\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  return name || t('New plugin')
}

async function createPlugin(rawName: unknown): Promise<PluginCreateResult> {
  await ensureDir()
  const id = randomUUID()
  const dir = pluginDirOf(id)
  if (!dir) return { ok: false, error: t('Invalid plugin id (it must be a uuid folder name)') }
  try {
    await fsp.mkdir(dir)
    await fsp.mkdir(path.join(dir, 'assets'))
    for (const file of scaffoldPluginFiles(pluginDisplayName(rawName))) {
      const full = path.join(dir, file.path)
      await fsp.mkdir(path.dirname(full), { recursive: true })
      await fsp.writeFile(full, file.content, 'utf-8')
    }
    return { ok: true, id, dir }
  } catch (err) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    return { ok: false, error: t('Could not create the plugin template: {0}', errText(err)) }
  }
}

async function writePluginTypes(id: unknown): Promise<PluginWriteTypesResult> {
  const dir = pluginDirOf(id)
  if (!dir) return { ok: false, error: t('Invalid plugin id (it must be a uuid folder name)') }
  try {
    const stat = await fsp.stat(dir)
    if (!stat.isDirectory()) return { ok: false, error: t('The plugin folder is gone') }
    const full = path.join(dir, 'unyra.d.ts')
    await fsp.writeFile(full, UNYRA_DTS, 'utf-8')
    return { ok: true, path: full }
  } catch (err) {
    if (isMissing(err)) return { ok: false, error: t('The plugin folder is gone') }
    return { ok: false, error: t('Could not write the plugin type declarations: {0}', errText(err)) }
  }
}

/* ---------- Toggle ---------- */

async function setPluginEnabled(id: unknown, enabled: unknown): Promise<Result> {
  const dir = pluginDirOf(id)
  if (!dir) return { ok: false, error: t('Invalid plugin id (it must be a uuid folder name)') }
  const name = path.basename(dir)
  const on = enabled === true
  if (on) {
    const source = await readPluginSource(name)
    if (!source.ok) return source
  }
  const list = await readEnabled()
  const next = on ? [...list, name] : list.filter((x) => x !== name)
  return writeEnabled(next)
}

/* ---------- data.jsonl ---------- */

async function readPluginData(id: unknown): Promise<PluginDataResult> {
  const full = pluginFileOf(id, 'data.jsonl')
  if (!full) return { ok: false, error: t('Invalid plugin id (it must be a uuid folder name)') }
  try {
    const stat = await fsp.stat(full)
    if (stat.size > MAX_DATA_BYTES) return { ok: false, error: t('The plugin data file is too large') }
    const text = await fsp.readFile(full, 'utf-8')
    const values: unknown[] = []
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        values.push(JSON.parse(line))
      } catch {
        // Skip bad lines: plugin data can be hand-edited; one dirty line must not lock the whole config
      }
    }
    return { ok: true, values }
  } catch (err) {
    if (isMissing(err)) return { ok: true, values: [] }
    return { ok: false, error: t("Couldn't read the plugin data: {0}", errText(err)) }
  }
}

function jsonLine(value: unknown): string | null {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? null : text
  } catch {
    return null
  }
}

async function appendPluginData(id: unknown, value: unknown): Promise<Result> {
  const full = pluginFileOf(id, 'data.jsonl')
  if (!full) return { ok: false, error: t('Invalid plugin id (it must be a uuid folder name)') }
  const line = jsonLine(value)
  if (line == null) return { ok: false, error: t('Plugin data must be a serializable JSON value') }
  try {
    const stat = await fsp.stat(full).catch(() => null)
    if (stat && stat.size > MAX_DATA_BYTES) return { ok: false, error: t('The plugin data file is too large') }
    await fsp.appendFile(full, line + '\n', 'utf-8')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: t("Couldn't write the plugin data: {0}", errText(err)) }
  }
}

async function replacePluginData(id: unknown, values: unknown): Promise<Result> {
  const full = pluginFileOf(id, 'data.jsonl')
  if (!full) return { ok: false, error: t('Invalid plugin id (it must be a uuid folder name)') }
  if (!Array.isArray(values)) return { ok: false, error: t('Plugin data must be an array') }
  const lines: string[] = []
  for (const value of values) {
    const line = jsonLine(value)
    if (line == null) return { ok: false, error: t('Plugin data must be a serializable JSON value') }
    lines.push(line)
  }
  try {
    const text = lines.length ? lines.join('\n') + '\n' : ''
    if (Buffer.byteLength(text, 'utf-8') > MAX_DATA_BYTES) {
      return { ok: false, error: t('The plugin data file is too large') }
    }
    const tmp = full + '.tmp'
    await fsp.writeFile(tmp, text, 'utf-8')
    await fsp.rename(tmp, full)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: t("Couldn't write the plugin data: {0}", errText(err)) }
  }
}

/** Probe whether a command is directly callable in PATH and get its version. */
function probeTool(
  command: string,
  args: string[],
  shell = false,
): Promise<{ available: boolean; version?: string; error?: string }> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: 5000, windowsHide: true, encoding: 'utf8', shell, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve({ available: false, error: err.message })
          return
        }
        const version = String(stdout ?? '').trim()
        resolve(version ? { available: true, version } : { available: true })
      },
    )
  })
}

/** Read package.json in the plugin directory; report missing / broken honestly without blocking the details page. */
async function readPackageEnvironment(
  dir: string,
): Promise<{ exists: boolean; path: string; scripts: PluginScript[]; error?: string }> {
  const file = path.join(dir, 'package.json')
  try {
    const raw = await fsp.readFile(file, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    const scriptsRaw =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>).scripts
        : undefined
    const scripts: PluginScript[] = []
    if (scriptsRaw && typeof scriptsRaw === 'object' && !Array.isArray(scriptsRaw)) {
      for (const [name, command] of Object.entries(scriptsRaw)) {
        if (typeof command === 'string' && name.trim()) scripts.push({ name, command })
      }
    }
    return { exists: true, path: file, scripts }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { exists: false, path: file, scripts: [] }
    return { exists: true, path: file, scripts: [], error: t('Could not parse package.json: {0}', errText(err)) }
  }
}

/** Environment probe for the plugin details page: node / npm / package.json scripts. */
async function pluginEnvironment(id: unknown): Promise<PluginEnvironmentResult> {
  const dir = typeof id === 'string' ? pluginDirOf(id.trim()) : null
  if (!dir) return { ok: false, error: t('Invalid plugin id') }
  const [node, npm, packageJson, nodeModules] = await Promise.all([
    probeTool('node', ['--version']),
    probeTool('npm', ['--version'], process.platform === 'win32'),
    readPackageEnvironment(dir),
    fsp
      .stat(path.join(dir, 'node_modules'))
      .then((stat) => stat.isDirectory())
      .catch(() => false),
  ])
  const env: PluginEnvironment = { node, npm, nodeModules, packageJson }
  return { ok: true, env }
}

/** Run npm in the plugin directory and collect output; shared by install and scripts. */
function runNpm(cwd: string, args: string[]): Promise<PluginScriptRunResult> {
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32'
    const command = isWindows ? process.env.ComSpec || 'cmd.exe' : 'npm'
    const fullArgs = isWindows ? ['/d', '/s', '/c', 'npm', ...args] : args
    const child = spawn(command, fullArgs, {
      cwd,
      windowsHide: true,
      env: { ...process.env, FORCE_COLOR: '0' },
    })
    let output = ''
    let timedOut = false
    let done = false
    const append = (chunk: Buffer | string): void => {
      output = (output + String(chunk)).slice(-64 * 1024)
    }
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, 10 * 60 * 1000)
    const finish = (result: PluginScriptRunResult): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(result)
    }
    child.stdout?.on('data', append)
    child.stderr?.on('data', append)
    child.on('error', (err) => {
      finish({ ok: false, code: -1, output, error: t('Could not start the script: {0}', err.message) })
    })
    child.on('close', (code) => {
      if (timedOut) {
        finish({ ok: false, code: -1, output, error: t('The script timed out (10 minutes)') })
        return
      }
      const exitCode = typeof code === 'number' ? code : -1
      finish({ ok: exitCode === 0, code: exitCode, output, ...(exitCode === 0 ? {} : { error: t('Script exit code: {0}', String(exitCode)) }) })
    })
  })
}

/** Allow only scripts that really exist in package.json; script names are restricted to common safe npm characters. */
async function runPluginScript(id: unknown, scriptName: unknown): Promise<PluginScriptRunResult> {
  const dir = typeof id === 'string' ? pluginDirOf(id.trim()) : null
  if (!dir) return { ok: false, code: -1, output: '', error: t('Invalid plugin id') }
  const name = typeof scriptName === 'string' ? scriptName.trim() : ''
  if (!/^[A-Za-z0-9:_-]{1,64}$/.test(name)) {
    return { ok: false, code: -1, output: '', error: t('Invalid script name') }
  }
  const pkg = await readPackageEnvironment(dir)
  if (!pkg.exists) return { ok: false, code: -1, output: '', error: t('The plugin has no package.json') }
  if (!pkg.scripts.some((script) => script.name === name)) {
    return { ok: false, code: -1, output: '', error: t('package.json has no such script') }
  }
  return runNpm(dir, ['run', name])
}

/** Details page "install dependencies": runs npm install only when package.json exists in the plugin directory. */
async function installPluginDependencies(id: unknown): Promise<PluginScriptRunResult> {
  const dir = typeof id === 'string' ? pluginDirOf(id.trim()) : null
  if (!dir) return { ok: false, code: -1, output: '', error: t('Invalid plugin id') }
  const pkg = await readPackageEnvironment(dir)
  if (!pkg.exists) return { ok: false, code: -1, output: '', error: t('The plugin has no package.json') }
  return runNpm(dir, ['install'])
}

/** External .uxt: extract to a temp directory first; rename to plugins/{uuid}/ only after validation. Not enabled automatically. */
async function installUxt(filePath: unknown): Promise<PluginInstallResult> {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    return { ok: false, error: t('No plugin package selected') }
  }
  const source = path.resolve(filePath.trim())
  if (path.extname(source).toLowerCase() !== '.uxt') return { ok: false, error: t('The plugin package must be a .uxt file') }
  let buffer: Buffer
  try {
    const stat = await fsp.stat(source)
    if (!stat.isFile()) return { ok: false, error: t('The plugin package is not a file') }
    if (stat.size > 64 * 1024 * 1024) return { ok: false, error: t('The plugin package is too large (the limit is 64 MB)') }
    buffer = await fsp.readFile(source)
  } catch (err) {
    return { ok: false, error: t("Couldn't read the plugin package: {0}", errText(err)) }
  }

  let pkg: UxtPackage
  try {
    pkg = readUxt(buffer)
  } catch (err) {
    return { ok: false, error: t('The plugin package is invalid: {0}', errText(err)) }
  }

  const root = await ensureDir()
  const id = randomUUID()
  const dir = path.join(root, id)
  const temp = path.join(root, `.install-${id}`)
  try {
    await fsp.mkdir(temp, { recursive: true })
    for (const file of pkg.files) {
      const full = path.join(temp, file.path)
      await fsp.mkdir(path.dirname(full), { recursive: true })
      await fsp.writeFile(full, file.data)
    }
    await fsp.rename(temp, dir)
  } catch (err) {
    await fsp.rm(temp, { recursive: true, force: true }).catch(() => undefined)
    return { ok: false, error: t('Plugin installation failed: {0}', errText(err)) }
  }
  return {
    ok: true,
    id,
    name: typeof pkg.manifest.name === 'string' && pkg.manifest.name.trim() ? pkg.manifest.name.trim() : id,
    dir,
    enabled: false,
  }
}

/** Delete the plugin directory and remove it from enabled.json. */
async function deletePlugin(id: unknown): Promise<PluginDeleteResult> {
  const dir = typeof id === 'string' ? pluginDirOf(id.trim()) : null
  if (!dir) return { ok: false, error: t('Invalid plugin id') }
  const pluginId = path.basename(dir)
  try {
    const list = await readEnabled()
    if (list.includes(pluginId)) {
      const written = await writeEnabled(list.filter((name) => name !== pluginId))
      if (!written.ok) return written
    }
    await fsp.rm(dir, { recursive: true, force: true })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: t('Failed to delete the plugin: {0}', errText(err)) }
  }
}

/** Open the plugin root directory, or a specific plugin's directory, in the system file manager. */
async function revealPlugins(id?: unknown): Promise<Result> {
  try {
    const dir = typeof id === 'string' && id.trim() ? pluginDirOf(id.trim()) : await ensureDir()
    if (!dir) return { ok: false, error: t('Invalid plugin id') }
    const err = await shell.openPath(dir)
    return err ? { ok: false, error: err } : { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/* ---------- IPC registration ---------- */

/**
 * Read cookies of the plugin-specific webview.
 *
 * Only the combination "valid plugin id + caller is a webview + that webview's session is exactly
 * persist:plugin-{id}" is allowed; returned cookies are taken from that session only. Cookie values are
 * not echoed to logs, to avoid leaking SESSDATA-like tokens into the terminal.
 */
async function readPluginWebviewCookies(
  id: unknown,
  webContentsId: unknown,
  url: unknown,
): Promise<PluginWebViewCookiesResult> {
  const pluginId = typeof id === 'string' ? id.trim() : ''
  if (!pluginDirOf(pluginId)) return { ok: false, error: t('Invalid plugin id') }

  const wcId = Number(webContentsId)
  if (!Number.isInteger(wcId) || wcId <= 0) return { ok: false, error: t('Invalid page process id') }

  const wc = webContents.fromId(wcId)
  if (!wc || wc.isDestroyed()) return { ok: false, error: t('The page is already closed') }
  if (wc.getType() !== 'webview') return { ok: false, error: t('Cookies can only be read from the plugin page') }

  const expected = session.fromPartition(pluginWebPartition(pluginId))
  const actual = wc.session
  const sameSession =
    actual === expected ||
    (typeof actual.getStoragePath === 'function' &&
      typeof expected.getStoragePath === 'function' &&
      actual.getStoragePath() !== null &&
      actual.getStoragePath() === expected.getStoragePath())
  if (!sameSession) return { ok: false, error: t('This page does not belong to the current plugin') }

  let filterUrl: string | undefined
  if (typeof url === 'string' && url.trim()) {
    try {
      const parsed = new URL(url.trim())
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol')
      filterUrl = parsed.href
    } catch {
      return { ok: false, error: t('The cookie URL must be an http(s) link') }
    }
  } else {
    const current = wc.getURL()
    if (/^https?:/i.test(current)) filterUrl = current
  }

  try {
    const list = await expected.cookies.get(filterUrl ? { url: filterUrl } : {})
    const cookies: PluginWebViewCookie[] = list.map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain ?? '',
      path: cookie.path ?? '/',
      secure: cookie.secure ?? false,
      httpOnly: cookie.httpOnly ?? false,
      session: cookie.session ?? false,
      ...(typeof cookie.expirationDate === 'number' ? { expirationDate: cookie.expirationDate } : {}),
      ...(cookie.sameSite ? { sameSite: cookie.sameSite } : {}),
    }))
    return { ok: true, cookies }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('Could not read cookies') }
  }
}

export function registerPluginIpc(): void {
  rpcMain.handle('plugins:list', () => listPlugins())
  rpcMain.handle('plugins:read', (_e, id: unknown) => readPluginSource(id))
  rpcMain.handle('plugins:setEnabled', (_e, id: unknown, enabled: unknown) => setPluginEnabled(id, enabled))
  rpcMain.handle('plugins:reveal', (_e, id: unknown) => revealPlugins(id))
  rpcMain.handle('plugins:detail', (_e, id: unknown) => pluginEnvironment(id))
  rpcMain.handle('plugins:runScript', (_e, id: unknown, name: unknown) => runPluginScript(id, name))
  rpcMain.handle('plugins:installDeps', (_e, id: unknown) => installPluginDependencies(id))
  rpcMain.handle('plugins:installUxt', (_e, filePath: unknown) => installUxt(filePath))
  rpcMain.handle('plugins:delete', (_e, id: unknown) => deletePlugin(id))
  rpcMain.handle('plugins:create', (_e, name: unknown) => createPlugin(name))
  rpcMain.handle('plugins:writeTypes', (_e, id: unknown) => writePluginTypes(id))
  rpcMain.handle('plugins:webviewCookies', (_e, id: unknown, webContentsId: unknown, url: unknown) =>
    readPluginWebviewCookies(id, webContentsId, url),
  )
  rpcMain.handle('plugins:dataRead', (_e, id: unknown) => readPluginData(id))
  rpcMain.handle('plugins:dataAppend', (_e, id: unknown, value: unknown) => appendPluginData(id, value))
  rpcMain.handle('plugins:dataReplace', (_e, id: unknown, values: unknown) => replacePluginData(id, values))
}
