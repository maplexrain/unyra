/**
 * 插件能力的第二批主进程通道：KV 小存储与通用 HTTP。
 *
 * 为什么独立成文件：`electron/plugins.ts` 已经负责目录扫描、源码递送、启用清单、
 * data.jsonl 与 .uxt 安装，再往里塞 KV 和 HTTP 会把它推过体积红线。这里只碰
 * `plugins/{uuid}/kv.json` 与一次性的 HTTP 请求，目录边界复用 plugins.ts 的
 * `pluginDirOf()`，不另写一套 UUID 校验。
 *
 * 信任模型与插件其余能力一致：插件是用户自己装的本地代码，通道提供的是
 * 「不必让插件自己碰 Node」的便利，不是恶意代码沙箱。网络请求仍只认 http(s)，
 * 请求方法、体积与时间都有硬上限。
 */
import { BrowserWindow, clipboard, dialog, ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { t } from './i18n'
import { pluginDirOf } from './plugins'
import { createKeyedQueue } from '../shared/keyedQueue'
import { salvageJsonObject } from '../shared/repairJson'
import type {
  PluginFileEntry,
  PluginFileHandleInfo,
  PluginFileHandleStatResult,
  PluginFilePickerOptions,
  PluginFilesHomeResult,
  PluginFilesListResult,
  PluginFilesPickResult,
  PluginFilesTextResult,
  PluginHttpRequest,
  PluginHttpResult,
  PluginKvGetResult,
  PluginKvKeysResult,
} from '../shared/ipc'

/** kv.json 上限：配置与索引够用，不放行大对象 */
const MAX_KV_BYTES = 2 * 1024 * 1024
/** 单个键名上限，防止拿超长字符串把文件撑坏 */
const MAX_KEY_LENGTH = 200
/** HTTP 请求体上限 */
const MAX_REQUEST_BODY = 1024 * 1024
/** HTTP 响应读取上限 */
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 20_000
const MAX_TIMEOUT_MS = 60_000
/** 插件私有 files/ 整目录上限与单文件上限 */
const FILES_MAX_BYTES = 20 * 1024 * 1024
const FILE_MAX_BYTES = 5 * 1024 * 1024
/** 用户选择句柄的有效期；过期后必须重新选，避免长期保留任意路径能力 */
const HANDLE_TTL_MS = 30 * 60 * 1000
const MAX_HANDLES_PER_PLUGIN = 32

/** hop-by-hop / 由 fetch 自己决定的头，不允许插件覆盖 */
const BLOCKED_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'upgrade',
  'expect',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
])

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** 流式读到上限为止；不能先 arrayBuffer() 再截，大响应会先把内存打爆 */
async function readLimited(res: Response, limit: number): Promise<{ text: string; truncated: boolean }> {
  const reader = res.body?.getReader()
  if (!reader) return { text: '', truncated: false }
  const chunks: Uint8Array[] = []
  let total = 0
  let truncated = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      const remain = limit - total
      if (remain <= 0) {
        truncated = true
        break
      }
      if (value.byteLength > remain) {
        chunks.push(value.subarray(0, remain))
        total += remain
        truncated = true
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  } finally {
    if (truncated) await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { text: new TextDecoder('utf-8').decode(merged), truncated }
}

function kvFileOf(id: unknown): string | null {
  const dir = pluginDirOf(id)
  if (!dir) return null
  const full = path.resolve(dir, 'kv.json')
  return path.dirname(full) === dir ? full : null
}

function normalizeKey(raw: unknown): string {
  const key = typeof raw === 'string' ? raw.trim() : ''
  if (!key) throw new Error(t('KV 键不能为空'))
  if (key.length > MAX_KEY_LENGTH) throw new Error(t('KV 键太长（最多 {0} 个字符）', MAX_KEY_LENGTH))
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    throw new Error(t('KV 键名不合法：{0}', key))
  }
  return key
}

async function readKv(id: unknown): Promise<Record<string, unknown>> {
  const file = kvFileOf(id)
  if (!file) throw new Error(t('插件 id 不合法'))
  let text = ''
  try {
    text = await fsp.readFile(file, 'utf-8')
    const raw = JSON.parse(text) as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  } catch (err) {
    // 首次没有文件：空 KV。文件坏了则直接报错，不能默默当空表再覆盖掉原数据。
    if (typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT') return {}
    // 例外：旧版并发写留下过「完整对象 + 末尾垃圾」的文件。前面能救回来就先救，
    // 下一次 kvSet 会用这份对象原子重写成合法 JSON；救不回来仍按损坏报错。
    if (err instanceof SyntaxError) {
      const salvaged = salvageJsonObject(text)
      if (salvaged) {
        console.warn('[plugin:kv] 已从带尾部垃圾的 kv.json 恢复数据，等待下一次写入修复文件')
        return salvaged
      }
    }
    throw new Error(t('KV 文件损坏：{0}', errText(err)))
  }
}

async function writeKv(id: unknown, values: Record<string, unknown>): Promise<void> {
  const file = kvFileOf(id)
  if (!file) throw new Error(t('插件 id 不合法'))
  const text = JSON.stringify(values)
  if (Buffer.byteLength(text, 'utf-8') > MAX_KV_BYTES) {
    throw new Error(t('KV 超过 {0} MB 上限，请改用 data.jsonl', Math.round(MAX_KV_BYTES / 1024 / 1024)))
  }
  const temp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await fsp.writeFile(temp, text, 'utf-8')
    await fsp.rename(temp, file)
  } catch (err) {
    await fsp.rm(temp, { force: true }).catch(() => undefined)
    throw err
  }
}

/**
 * 同一插件的 KV 写「读整份 → 改一个键 → 原子替换」必须串行。
 * 两次并发写会共用 kv.json.tmp：先完成的那次把它 rename 走，后一次就 ENOENT。
 * 队列只认插件 id，不同插件仍可并行。
 */
const kvWrites = createKeyedQueue()

async function kvGet(id: unknown, key: unknown): Promise<PluginKvGetResult> {
  try {
    const values = await readKv(id)
    const k = normalizeKey(key)
    return {
      ok: true,
      ...(Object.prototype.hasOwnProperty.call(values, k) ? { value: values[k] } : {}),
    }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function kvSet(id: unknown, key: unknown, value: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await kvWrites(`kv:${String(id)}`, async () => {
      const values = await readKv(id)
      values[normalizeKey(key)] = value
      await writeKv(id, values)
    })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function kvDelete(id: unknown, key: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await kvWrites(`kv:${String(id)}`, async () => {
      const values = await readKv(id)
      delete values[normalizeKey(key)]
      await writeKv(id, values)
    })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function kvKeys(id: unknown): Promise<PluginKvKeysResult> {
  try {
    return { ok: true, keys: Object.keys(await readKv(id)) }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/* ---------- HTTP ---------- */

function httpHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const name = key.toLowerCase().trim()
    if (!name || BLOCKED_HEADERS.has(name) || typeof value !== 'string') continue
    out[name] = value
  }
  return out
}

async function pluginHttp(raw: unknown): Promise<PluginHttpResult> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: t('http.request 需要一个请求对象') }
  }
  const req = raw as PluginHttpRequest
  const target = typeof req.url === 'string' ? req.url.trim() : ''
  if (!/^https?:\/\//i.test(target)) {
    return { ok: false, error: t('只支持 http(s) 地址') }
  }
  const method = (typeof req.method === 'string' ? req.method.trim().toUpperCase() : 'GET') as string
  if (!METHODS.has(method)) return { ok: false, error: t('不支持的请求方法：{0}', method) }
  const body = typeof req.body === 'string' ? req.body : ''
  if (Buffer.byteLength(body, 'utf-8') > MAX_REQUEST_BODY) {
    return { ok: false, error: t('请求体超过 {0} MB 上限', Math.round(MAX_REQUEST_BODY / 1024 / 1024)) }
  }
  const timeout =
    typeof req.timeoutMs === 'number' && Number.isFinite(req.timeoutMs)
      ? Math.min(MAX_TIMEOUT_MS, Math.max(1000, Math.round(req.timeoutMs)))
      : DEFAULT_TIMEOUT_MS

  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeout)
  try {
    const res = await fetch(target, {
      method,
      redirect: 'follow',
      signal: ac.signal,
      headers: httpHeaders(req.headers),
      ...(body && method !== 'GET' && method !== 'HEAD' ? { body } : {}),
    })
    const { text, truncated } = await readLimited(res, MAX_RESPONSE_BYTES)
    return {
      ok: true,
      status: res.status,
      finalUrl: res.url || target,
      body: text,
      ...(truncated ? { truncated: true } : {}),
    }
  } catch (err) {
    if (ac.signal.aborted) return { ok: false, error: t('请求超时（{0} 秒）：{1}', Math.round(timeout / 1000), errText(err)) }
    return { ok: false, error: errText(err) }
  } finally {
    clearTimeout(timer)
  }
}

/* ---------- 插件私有文件目录 ---------- */

function filesRootOf(id: unknown): string {
  const dir = pluginDirOf(id)
  if (!dir) throw new Error(t('插件 id 不合法'))
  return path.join(dir, 'files')
}

/** 相对路径只允许在 files/ 里；空串代表根目录 */
function cleanRelPath(raw: unknown): string {
  const rel = typeof raw === 'string' ? raw.replace(/\\/g, '/').trim() : ''
  if (rel.startsWith('/') || /^[a-zA-Z]:/.test(rel)) throw new Error(t('文件路径必须是相对路径'))
  const parts = rel.split('/').filter((part) => part && part !== '.')
  if (parts.some((part) => part === '..')) throw new Error(t('文件路径不能越出插件目录'))
  return parts.join('/')
}

async function realInside(root: string, full: string): Promise<void> {
  const resolvedRoot = await fsp.realpath(root)
  try {
    const resolved = await fsp.realpath(full)
    if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
      throw new Error(t('文件路径不能越出插件目录'))
    }
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT') return
    throw err
  }
}

/** files/ 根必须是真目录；被用户替换成符号链接时直接拒绝，避免整棵树落在盘外。 */
async function ensureFilesRoot(root: string): Promise<void> {
  await fsp.mkdir(root, { recursive: true })
  const stat = await fsp.lstat(root)
  if (stat.isSymbolicLink()) throw new Error(t('插件文件目录不能是符号链接'))
}

async function resolveFilesPath(
  id: unknown,
  raw: unknown,
  createRoot = true,
  checkFinal = true,
): Promise<{ root: string; full: string; rel: string }> {
  const root = filesRootOf(id)
  if (createRoot) await ensureFilesRoot(root)
  const rel = cleanRelPath(raw)
  const full = path.resolve(root, rel)
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error(t('文件路径不能越出插件目录'))
  if (checkFinal) await realInside(root, full)
  return { root, full, rel }
}

/**
 * 目标可能还不存在（写新文件 / 新建目录）：从它往上找最近一个已存在的祖先，
 * 用 realpath 确认祖先仍在 files/ 内。这样 `files/link -> /outside` 下的写入
 * 会在 mkdir 之前被拦住，而不是先在外盘建出目录再报错。
 */
async function existingAncestorInside(root: string, target: string): Promise<void> {
  const resolvedRoot = await fsp.realpath(root)
  let probe = target
  while (true) {
    try {
      const resolved = await fsp.realpath(probe)
      if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
        throw new Error(t('文件路径不能越出插件目录'))
      }
      return
    } catch (err) {
      if (typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT') {
        const parent = path.dirname(probe)
        if (parent === probe) break
        probe = parent
        continue
      }
      throw err
    }
  }
  throw new Error(t('文件路径不能越出插件目录'))
}

async function dirBytes(root: string): Promise<number> {
  let total = 0
  const entries = await fsp.readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) total += await dirBytes(full)
    else if (entry.isFile()) total += (await fsp.stat(full)).size
  }
  return total
}

async function filesHome(id: unknown): Promise<PluginFilesHomeResult> {
  try {
    const root = filesRootOf(id)
    await ensureFilesRoot(root)
    return { ok: true, root, maxBytes: FILES_MAX_BYTES, fileMaxBytes: FILE_MAX_BYTES }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function filesList(id: unknown, rel: unknown): Promise<PluginFilesListResult> {
  try {
    const { full, rel: parent } = await resolveFilesPath(id, rel)
    const entries: PluginFileEntry[] = []
    for (const item of await fsp.readdir(full, { withFileTypes: true })) {
      const childRel = parent ? `${parent}/${item.name}` : item.name
      const stat = await fsp.stat(path.join(full, item.name))
      entries.push({
        name: item.name,
        path: childRel,
        kind: item.isDirectory() ? 'dir' : 'file',
        size: item.isFile() ? stat.size : 0,
        mtime: stat.mtimeMs,
      })
    }
    return { ok: true, entries }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function filesRead(id: unknown, rel: unknown): Promise<PluginFilesTextResult> {
  try {
    const { full } = await resolveFilesPath(id, rel)
    const stat = await fsp.stat(full)
    if (!stat.isFile()) throw new Error(t('这不是一个文件'))
    if (stat.size > FILE_MAX_BYTES) throw new Error(t('文件超过 {0} MB 上限', Math.round(FILE_MAX_BYTES / 1024 / 1024)))
    return { ok: true, text: await fsp.readFile(full, 'utf-8') }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/** 先写同目录临时文件再 rename，避免写到一半留下半截正文。 */
async function writeTextAtomic(target: string, text: string): Promise<void> {
  const temp = target + '.tmp-' + randomUUID()
  try {
    await fsp.writeFile(temp, text, 'utf-8')
    await fsp.rename(temp, target)
  } catch (err) {
    await fsp.rm(temp, { force: true }).catch(() => {})
    throw err
  }
}

async function filesWrite(id: unknown, rel: unknown, text: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (typeof text !== 'string') throw new Error(t('文件内容必须是字符串'))
    const bytes = Buffer.byteLength(text, 'utf-8')
    if (bytes > FILE_MAX_BYTES) throw new Error(t('文件超过 {0} MB 上限', Math.round(FILE_MAX_BYTES / 1024 / 1024)))
    const { root, full, rel: pathRel } = await resolveFilesPath(id, rel)
    if (!pathRel) throw new Error(t('不能写插件根目录'))
    const used = await dirBytes(root)
    let previous = 0
    try {
      previous = (await fsp.stat(full)).size
    } catch {}
    if (used - previous + bytes > FILES_MAX_BYTES) {
      throw new Error(t('插件文件目录超过 {0} MB 上限', Math.round(FILES_MAX_BYTES / 1024 / 1024)))
    }
    await existingAncestorInside(root, path.dirname(full))
    await fsp.mkdir(path.dirname(full), { recursive: true })
    await realInside(root, path.dirname(full))
    await writeTextAtomic(full, text)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function filesMkdir(id: unknown, rel: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { root, full } = await resolveFilesPath(id, rel)
    await existingAncestorInside(root, path.dirname(full))
    await fsp.mkdir(full, { recursive: true })
    // 建完再确认一次：父链上的符号链接若是在检查后才出现，也不会被当成成功。
    await realInside(root, full)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function filesRemove(
  id: unknown,
  rel: unknown,
  recursive: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    // 最终目标可能是「指向外盘的符号链接」：它本身仍在 files/ 内，
    // 允许删链接；只有递归删除真目录时才用 realpath 校验目标。
    const { root, full, rel: pathRel } = await resolveFilesPath(id, rel, true, false)
    if (!pathRel) throw new Error(t('不能删除插件根目录'))
    await existingAncestorInside(root, path.dirname(full))
    const stat = await fsp.lstat(full)
    if (stat.isSymbolicLink()) await fsp.unlink(full)
    else {
      await realInside(root, full)
      await fsp.rm(full, { recursive: recursive === true, force: false })
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/* ---------- 用户选择文件 / 保存文件：token 能力句柄 ---------- */

interface HandleRecord {
  pluginId: string
  path: string
  name: string
  mode: 'open' | 'save'
  at: number
}

const handles = new Map<string, HandleRecord>()

function pruneHandles(): void {
  const now = Date.now()
  for (const [token, record] of handles) {
    if (now - record.at > HANDLE_TTL_MS) handles.delete(token)
  }
}

function handlesOf(pluginId: string): HandleRecord[] {
  pruneHandles()
  return [...handles.values()].filter((record) => record.pluginId === pluginId)
}

async function filesPick(id: unknown, raw: unknown): Promise<PluginFilesPickResult> {
  try {
    const pluginId = typeof id === 'string' ? id : ''
    if (!pluginDirOf(pluginId)) throw new Error(t('插件 id 不合法'))
    const opts = (raw && typeof raw === 'object' ? raw : {}) as PluginFilePickerOptions
    const mode = opts.mode === 'save' ? 'save' : 'open'
    const filters = Array.isArray(opts.filters)
      ? opts.filters
          .filter((f): f is { name: string; extensions: string[] } => !!f && typeof f.name === 'string' && Array.isArray(f.extensions))
          .map((f) => ({ name: f.name, extensions: f.extensions.map(String) }))
      : undefined
    const win = BrowserWindow.getFocusedWindow()
    if (mode === 'save') {
      const result = win
        ? await dialog.showSaveDialog(win, {
            title: typeof opts.title === 'string' ? opts.title : undefined,
            defaultPath: typeof opts.defaultName === 'string' ? path.basename(opts.defaultName) : undefined,
            filters,
          })
        : await dialog.showSaveDialog({
            title: typeof opts.title === 'string' ? opts.title : undefined,
            defaultPath: typeof opts.defaultName === 'string' ? path.basename(opts.defaultName) : undefined,
            filters,
          })
      if (result.canceled || !result.filePath) return { ok: true, handles: [] }
      pruneHandles()
      if (handlesOf(pluginId).length >= MAX_HANDLES_PER_PLUGIN) throw new Error(t('未释放的文件句柄太多，请先 release()'))
      const token = randomUUID()
      const name = path.basename(result.filePath)
      handles.set(token, { pluginId, path: result.filePath, name, mode, at: Date.now() })
      return { ok: true, handles: [{ token, name, mode }] }
    }
    const properties: Array<'openFile' | 'multiSelections'> = ['openFile']
    if (opts.multiple === true) properties.push('multiSelections')
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: typeof opts.title === 'string' ? opts.title : undefined,
          properties,
          filters,
        })
      : await dialog.showOpenDialog({
          title: typeof opts.title === 'string' ? opts.title : undefined,
          properties,
          filters,
        })
    if (result.canceled) return { ok: true, handles: [] }
    pruneHandles()
    const current = handlesOf(pluginId).length
    const selected = result.filePaths.slice(0, Math.max(0, MAX_HANDLES_PER_PLUGIN - current))
    const out: PluginFileHandleInfo[] = selected.map((filePath) => {
      const token = randomUUID()
      const name = path.basename(filePath)
      handles.set(token, { pluginId, path: filePath, name, mode: 'open', at: Date.now() })
      return { token, name, mode: 'open' as const }
    })
    return { ok: true, handles: out }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

function handleOf(pluginId: unknown, token: unknown): HandleRecord {
  pruneHandles()
  const id = typeof pluginId === 'string' ? pluginId : ''
  const key = typeof token === 'string' ? token : ''
  const record = handles.get(key)
  if (!record || record.pluginId !== id) throw new Error(t('文件句柄无效或已过期'))
  return record
}

async function filesHandleRead(id: unknown, token: unknown): Promise<PluginFilesTextResult> {
  try {
    const record = handleOf(id, token)
    const stat = await fsp.stat(record.path)
    if (!stat.isFile()) throw new Error(t('这不是一个文件'))
    if (stat.size > FILE_MAX_BYTES) throw new Error(t('文件超过 {0} MB 上限', Math.round(FILE_MAX_BYTES / 1024 / 1024)))
    return { ok: true, text: await fsp.readFile(record.path, 'utf-8') }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function filesHandleWrite(
  id: unknown,
  token: unknown,
  text: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (typeof text !== 'string') throw new Error(t('文件内容必须是字符串'))
    if (Buffer.byteLength(text, 'utf-8') > FILE_MAX_BYTES) {
      throw new Error(t('文件超过 {0} MB 上限', Math.round(FILE_MAX_BYTES / 1024 / 1024)))
    }
    const record = handleOf(id, token)
    await writeTextAtomic(record.path, text)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function filesHandleStat(id: unknown, token: unknown): Promise<PluginFileHandleStatResult> {
  try {
    const record = handleOf(id, token)
    const stat = await fsp.stat(record.path)
    return { ok: true, name: record.name, mode: record.mode, size: stat.size, mtime: stat.mtimeMs }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

function filesHandleRelease(id: unknown, token: unknown): { ok: true } {
  pruneHandles()
  const key = typeof token === 'string' ? token : ''
  if (handles.get(key)?.pluginId === id) handles.delete(key)
  return { ok: true }
}

function clipboardWrite(text: unknown): { ok: true } | { ok: false; error: string } {
  try {
    if (typeof text !== 'string') throw new Error(t('剪贴板内容必须是字符串'))
    clipboard.writeText(text)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/** 挂在 app ready 之前，与 registerPluginIpc 同一条纪律。 */
export function registerPluginExtrasIpc(): void {
  ipcMain.handle('plugins:kvGet', (_e, id: unknown, key: unknown) => kvGet(id, key))
  ipcMain.handle('plugins:kvSet', (_e, id: unknown, key: unknown, value: unknown) => kvSet(id, key, value))
  ipcMain.handle('plugins:kvDelete', (_e, id: unknown, key: unknown) => kvDelete(id, key))
  ipcMain.handle('plugins:kvKeys', (_e, id: unknown) => kvKeys(id))
  ipcMain.handle('plugins:http', (_e, req: unknown) => pluginHttp(req))
  ipcMain.handle('plugins:filesHome', (_e, id: unknown) => filesHome(id))
  ipcMain.handle('plugins:filesList', (_e, id: unknown, rel: unknown) => filesList(id, rel))
  ipcMain.handle('plugins:filesRead', (_e, id: unknown, rel: unknown) => filesRead(id, rel))
  ipcMain.handle('plugins:filesWrite', (_e, id: unknown, rel: unknown, text: unknown) => filesWrite(id, rel, text))
  ipcMain.handle('plugins:filesMkdir', (_e, id: unknown, rel: unknown) => filesMkdir(id, rel))
  ipcMain.handle('plugins:filesRemove', (_e, id: unknown, rel: unknown, recursive: unknown) =>
    filesRemove(id, rel, recursive),
  )
  ipcMain.handle('plugins:filesPick', (_e, id: unknown, opts: unknown) => filesPick(id, opts))
  ipcMain.handle('plugins:filesHandleRead', (_e, id: unknown, token: unknown) => filesHandleRead(id, token))
  ipcMain.handle('plugins:filesHandleWrite', (_e, id: unknown, token: unknown, text: unknown) =>
    filesHandleWrite(id, token, text),
  )
  ipcMain.handle('plugins:filesHandleStat', (_e, id: unknown, token: unknown) => filesHandleStat(id, token))
  ipcMain.handle('plugins:filesHandleRelease', (_e, id: unknown, token: unknown) => filesHandleRelease(id, token))
  ipcMain.handle('plugins:clipboardWrite', (_e, text: unknown) => clipboardWrite(text))
}
