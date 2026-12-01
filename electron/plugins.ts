/**
 * 插件目录（`{root}/plugins/`）：目录扫描、入口递送、封面、启用清单与插件数据。
 *
 * 2026-12 起一个插件是一个目录，目录名就是插件的 uuid：
 *   plugins/{uuid}/
 *     manifest.json          展示信息（name / version / description / author）
 *     main.{js|jsx|ts|tsx}   插件入口（编译执行在渲染层）
 *     src/ 等子目录          插件自己的模块（入口 + 模块源码一次性递送）
 *     unyra.d.ts             unyra 模块类型声明（可由设置页重建）
 *     cover.{png|jpg|jpeg|webp|svg}
 *     assets/                插件静态资源（由 unyra-plugin: 协议只读提供）
 *     data.jsonl             插件私有数据（一行一个 JSON 值）
 *
 * 为什么归主进程：插件是代码。目录结构、启用状态与数据文件属于应用，
 * 渲染层在这里只能「列出 / 读入口 / 开关 / 读写 data.jsonl / 打开目录」。
 * 真正的执行在渲染层（见 src/lib/plugins.ts），主进程只把源码安全地递过去。
 *
 * 只认 uuid 目录与固定入口名：`..`、盘符、任意嵌套路径一律拒绝——这条通道
 * 只该碰到 plugins/ 下的一层 uuid 目录。
 */
import { ipcMain, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { t } from './i18n'
import { currentRoot } from './storage'
import { scaffoldPluginFiles, UNYRA_DTS } from '../shared/pluginScaffold'

import type {
  PluginCreateResult,
  PluginDataResult,
  PluginEntry,
  PluginListResult,
  PluginManifest,
  PluginSourceFile,
  PluginSourceResult,
  PluginWriteTypesResult,
} from '../shared/ipc'

export type { PluginDataResult, PluginEntry, PluginListResult, PluginManifest, PluginSourceResult }

/** 数据根下的插件目录名 */
export const PLUGINS_DIR = 'plugins'
/** 启用清单的文件名（就放在插件目录里，跟着数据目录走） */
const ENABLED_FILE = 'enabled.json'
/** 入口源码上限：不是安全边界，是防呆（往这里拖错整包时当场说清楚） */
const MAX_PLUGIN_BYTES = 2 * 1024 * 1024
/** 单个模块上限 */
const MAX_MODULE_BYTES = 512 * 1024
/** 一次递给渲染层的源码总量与文件数上限 */
const MAX_SOURCE_TOTAL = 6 * 1024 * 1024
const MAX_SOURCE_FILES = 300
/** 封面上限：列表里要转成 data URL，太大拖慢设置页与顶栏 */
const MAX_COVER_BYTES = 1.5 * 1024 * 1024
/** data.jsonl 上限 */
const MAX_DATA_BYTES = 8 * 1024 * 1024

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAIN_RE = /^main\.(js|jsx|ts|tsx)$/i
const MAIN_PRIORITY = ['main.tsx', 'main.ts', 'main.jsx', 'main.js']
const COVER_RE = /^cover\.(png|jpg|jpeg|webp|svg)$/i
/** 可被模块加载器 import 的文件；.d.ts 只是给编辑器看的，不进运行时 */
const SOURCE_RE = /\.(js|jsx|ts|tsx|mjs|cjs|json)$/i
const SKIP_FILES = new Set(['manifest.json', 'data.jsonl', 'enabled.json', 'package.json', 'tsconfig.json', 'README.md'])

type Result = { ok: true } | { ok: false; error: string }

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const isMissing = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT'

/** 插件目录的绝对路径 */
export const pluginsDir = (): string => path.join(currentRoot(), PLUGINS_DIR)

/** 插件 id（uuid）→ 绝对目录；不合法返回 null。也供 unyra-plugin: 资源协议做边界校验。 */
export function pluginDirOf(id: unknown): string | null {
  if (typeof id !== 'string') return null
  const name = id.trim()
  if (!UUID_RE.test(name)) return null
  const base = path.resolve(pluginsDir())
  const full = path.resolve(base, name)
  return path.dirname(full) === base ? full : null
}

/** 插件目录内一个固定文件名 → 绝对路径。 */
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

/* ---------- 启用清单 ---------- */

async function readEnabled(): Promise<string[]> {
  try {
    const raw = JSON.parse(await fsp.readFile(path.join(pluginsDir(), ENABLED_FILE), 'utf-8')) as {
      enabled?: unknown
    }
    return Array.isArray(raw?.enabled)
      ? raw.enabled.filter((id): id is string => typeof id === 'string' && UUID_RE.test(id))
      : []
  } catch {
    // 首次、手改坏了、或者还是旧的「单文件插件」清单：一律当一个都没启用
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

/* ---------- 目录扫描 ---------- */

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function parseManifest(raw: unknown): PluginManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const o = raw as Record<string, unknown>
  return {
    ...(stringField(o.name) ? { name: stringField(o.name)! } : {}),
    ...(stringField(o.version) ? { version: stringField(o.version)! } : {}),
    ...(stringField(o.description) ? { description: stringField(o.description)! } : {}),
    ...(stringField(o.author) ? { author: stringField(o.author)! } : {}),
    ...(stringField(o.main) ? { main: stringField(o.main)! } : {}),
  }
}

async function readManifest(dir: string): Promise<PluginManifest> {
  try {
    return parseManifest(JSON.parse(await fsp.readFile(path.join(dir, 'manifest.json'), 'utf-8')))
  } catch {
    return {}
  }
}

/** 在插件目录里找入口：manifest.main 优先，否则按 main.tsx → ts → jsx → js。 */
function pickMain(names: string[], manifest: PluginManifest): { main: string | null; error?: string } {
  if (manifest.main) {
    const wanted = manifest.main.trim()
    if (!MAIN_RE.test(wanted) || !names.includes(wanted)) {
      return { main: null, error: t('manifest.main 必须指向目录里存在的 main.js / jsx / ts / tsx') }
    }
    return { main: wanted }
  }
  const main = MAIN_PRIORITY.find((name) => names.includes(name)) ?? null
  return main ? { main } : { main: null, error: t('插件目录缺少 main.js / jsx / ts / tsx') }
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
    ...(cover ? { cover } : {}),
    bytes: stat?.size ?? 0,
    mtime: stat?.mtimeMs ?? 0,
    enabled: enabled.has(id),
    ...(picked.error ? { error: picked.error } : {}),
  }
}

/** 列出 plugins/ 下所有 uuid 目录。 */
async function listPlugins(): Promise<PluginListResult> {
  let dir: string
  try {
    dir = await ensureDir()
  } catch (err) {
    return { ok: false, error: t('插件目录建不出来：{0}', errText(err)) }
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
    return { ok: false, error: t('插件目录读不出来：{0}', errText(err)) }
  }
}

/* ---------- 入口与模块源码 ---------- */

const isSourceName = (name: string): boolean =>
  SOURCE_RE.test(name) && !name.endsWith('.d.ts') && !SKIP_FILES.has(name) && !COVER_RE.test(name)

/**
 * 递归收插件目录里的源码：入口 + src/ 等任意子目录里的 .ts/.tsx/.js/.jsx/.json。
 * assets/、隐藏目录、node_modules 不进来——它们是资源/依赖，不是要编译的模块。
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
      return t('插件目录读不出来：{0}', errText(err))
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
      if (files.length >= MAX_SOURCE_FILES) return t('插件源码文件太多（上限 {0} 个）', MAX_SOURCE_FILES)
      const full = path.join(dir, rel)
      const stat = await fsp.stat(full).catch(() => null)
      if (!stat || !stat.isFile()) continue
      if (stat.size > MAX_MODULE_BYTES) {
        return t('插件模块「{0}」太大了（上限 {1} KB）', rel, MAX_MODULE_BYTES / 1024)
      }
      total += stat.size
      if (total > MAX_SOURCE_TOTAL) return t('插件源码总量太大了（上限 {0} MB）', MAX_SOURCE_TOTAL / 1024 / 1024)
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
  if (!dir) return { ok: false, error: t('插件 id 不合法（必须是 uuid 目录名）') }
  const manifest = await readManifest(dir)
  let names: string[] = []
  try {
    names = (await fsp.readdir(dir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name)
  } catch (err) {
    if (isMissing(err)) return { ok: false, error: t('插件目录不在了') }
    return { ok: false, error: t('插件目录读不出来：{0}', errText(err)) }
  }
  const picked = pickMain(names, manifest)
  if (!picked.main) return { ok: false, error: picked.error ?? t('插件入口不合法') }
  const full = path.join(dir, picked.main)
  try {
    const stat = await fsp.stat(full)
    if (!stat.isFile()) return { ok: false, error: t('插件入口不是一个文件') }
    if (stat.size > MAX_PLUGIN_BYTES) {
      return { ok: false, error: t('插件入口太大了（{0} KB，上限 {1} KB）', Math.round(stat.size / 1024), MAX_PLUGIN_BYTES / 1024) }
    }
    const content = await fsp.readFile(full, 'utf-8')
    const collected = await collectSources(dir, picked.main, content)
    if (!collected.ok) return collected
    return { ok: true, content, files: collected.files }
  } catch (err) {
    if (isMissing(err)) return { ok: false, error: t('插件入口不在了') }
    return { ok: false, error: t('插件入口读不出来：{0}', errText(err)) }
  }
}

/* ---------- 脚手架与类型声明 ---------- */

function pluginDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return '新插件'
  const name = raw.replace(/[\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  return name || '新插件'
}

async function createPlugin(rawName: unknown): Promise<PluginCreateResult> {
  await ensureDir()
  const id = randomUUID()
  const dir = pluginDirOf(id)
  if (!dir) return { ok: false, error: t('插件 id 不合法（必须是 uuid 目录名）') }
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
    return { ok: false, error: t('插件模板创建失败：{0}', errText(err)) }
  }
}

async function writePluginTypes(id: unknown): Promise<PluginWriteTypesResult> {
  const dir = pluginDirOf(id)
  if (!dir) return { ok: false, error: t('插件 id 不合法（必须是 uuid 目录名）') }
  try {
    const stat = await fsp.stat(dir)
    if (!stat.isDirectory()) return { ok: false, error: t('插件目录不在了') }
    const full = path.join(dir, 'unyra.d.ts')
    await fsp.writeFile(full, UNYRA_DTS, 'utf-8')
    return { ok: true, path: full }
  } catch (err) {
    if (isMissing(err)) return { ok: false, error: t('插件目录不在了') }
    return { ok: false, error: t('插件类型声明写入失败：{0}', errText(err)) }
  }
}

/* ---------- 开关 ---------- */

async function setPluginEnabled(id: unknown, enabled: unknown): Promise<Result> {
  const dir = pluginDirOf(id)
  if (!dir) return { ok: false, error: t('插件 id 不合法（必须是 uuid 目录名）') }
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
  if (!full) return { ok: false, error: t('插件 id 不合法（必须是 uuid 目录名）') }
  try {
    const stat = await fsp.stat(full)
    if (stat.size > MAX_DATA_BYTES) return { ok: false, error: t('插件数据文件过大') }
    const text = await fsp.readFile(full, 'utf-8')
    const values: unknown[] = []
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        values.push(JSON.parse(line))
      } catch {
        // 坏行跳过：插件数据是用户可手改的，不让一行脏数据把整份配置锁死
      }
    }
    return { ok: true, values }
  } catch (err) {
    if (isMissing(err)) return { ok: true, values: [] }
    return { ok: false, error: t('插件数据读不出来：{0}', errText(err)) }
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
  if (!full) return { ok: false, error: t('插件 id 不合法（必须是 uuid 目录名）') }
  const line = jsonLine(value)
  if (line == null) return { ok: false, error: t('插件数据必须是可序列化的 JSON 值') }
  try {
    const stat = await fsp.stat(full).catch(() => null)
    if (stat && stat.size > MAX_DATA_BYTES) return { ok: false, error: t('插件数据文件过大') }
    await fsp.appendFile(full, line + '\n', 'utf-8')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: t('插件数据写不进去：{0}', errText(err)) }
  }
}

async function replacePluginData(id: unknown, values: unknown): Promise<Result> {
  const full = pluginFileOf(id, 'data.jsonl')
  if (!full) return { ok: false, error: t('插件 id 不合法（必须是 uuid 目录名）') }
  if (!Array.isArray(values)) return { ok: false, error: t('插件数据必须是数组') }
  const lines: string[] = []
  for (const value of values) {
    const line = jsonLine(value)
    if (line == null) return { ok: false, error: t('插件数据必须是可序列化的 JSON 值') }
    lines.push(line)
  }
  try {
    const text = lines.length ? lines.join('\n') + '\n' : ''
    if (Buffer.byteLength(text, 'utf-8') > MAX_DATA_BYTES) {
      return { ok: false, error: t('插件数据文件过大') }
    }
    const tmp = full + '.tmp'
    await fsp.writeFile(tmp, text, 'utf-8')
    await fsp.rename(tmp, full)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: t('插件数据写不进去：{0}', errText(err)) }
  }
}

/** 在系统文件管理器里打开插件根目录（用户往里放 uuid 目录） */
async function revealPlugins(): Promise<Result> {
  try {
    const dir = await ensureDir()
    const err = await shell.openPath(dir)
    return err ? { ok: false, error: err } : { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/* ---------- IPC 注册 ---------- */

export function registerPluginIpc(): void {
  ipcMain.handle('plugins:list', () => listPlugins())
  ipcMain.handle('plugins:read', (_e, id: unknown) => readPluginSource(id))
  ipcMain.handle('plugins:setEnabled', (_e, id: unknown, enabled: unknown) => setPluginEnabled(id, enabled))
  ipcMain.handle('plugins:reveal', () => revealPlugins())
  ipcMain.handle('plugins:create', (_e, name: unknown) => createPlugin(name))
  ipcMain.handle('plugins:writeTypes', (_e, id: unknown) => writePluginTypes(id))
  ipcMain.handle('plugins:dataRead', (_e, id: unknown) => readPluginData(id))
  ipcMain.handle('plugins:dataAppend', (_e, id: unknown, value: unknown) => appendPluginData(id, value))
  ipcMain.handle('plugins:dataReplace', (_e, id: unknown, values: unknown) => replacePluginData(id, values))
}
