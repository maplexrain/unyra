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
import { ipcMain } from 'electron'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { t } from './i18n'
import { pluginDirOf } from './plugins'
import type {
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
  try {
    const raw = JSON.parse(await fsp.readFile(file, 'utf-8')) as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  } catch (err) {
    // 首次没有文件：空 KV。文件坏了则直接报错，不能默默当空表再覆盖掉原数据。
    if (typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT') return {}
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
  const temp = file + '.tmp'
  await fsp.writeFile(temp, text, 'utf-8')
  await fsp.rename(temp, file)
}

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
    const values = await readKv(id)
    values[normalizeKey(key)] = value
    await writeKv(id, values)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

async function kvDelete(id: unknown, key: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const values = await readKv(id)
    delete values[normalizeKey(key)]
    await writeKv(id, values)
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

/** 挂在 app ready 之前，与 registerPluginIpc 同一条纪律。 */
export function registerPluginExtrasIpc(): void {
  ipcMain.handle('plugins:kvGet', (_e, id: unknown, key: unknown) => kvGet(id, key))
  ipcMain.handle('plugins:kvSet', (_e, id: unknown, key: unknown, value: unknown) => kvSet(id, key, value))
  ipcMain.handle('plugins:kvDelete', (_e, id: unknown, key: unknown) => kvDelete(id, key))
  ipcMain.handle('plugins:kvKeys', (_e, id: unknown) => kvKeys(id))
  ipcMain.handle('plugins:http', (_e, req: unknown) => pluginHttp(req))
}
