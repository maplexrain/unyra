/**
 * Second batch of main-process channels for plugin capabilities: small KV store and generic HTTP.
 *
 * Why a separate file: `electron/plugins.ts` already handles directory scanning, source delivery,
 * enable list, data.jsonl and .uxt installation; stuffing KV and HTTP into it would push it over the
 * size limit. This file touches only `plugins/{uuid}/kv.json` and one-shot HTTP requests; it reuses
 * plugins.ts's `pluginDirOf()` for directory boundaries, with no separate UUID validation.
 *
 * Trust model matches the rest of plugin capabilities: plugins are local code installed by the user;
 * the channels provide the convenience of "no need for the plugin to touch Node itself", not a malicious
 * code sandbox. Network requests accept http(s) only; method, size, and time all have hard caps.
 */
import { rpcMain } from './rpc/main'
import { BrowserWindow, clipboard, dialog } from 'electron'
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

/** kv.json cap: enough for config and indexes; large objects are not allowed */
const MAX_KV_BYTES = 2 * 1024 * 1024
/** Per-key name cap, preventing an overlong string from corrupting the file */
const MAX_KEY_LENGTH = 200
/** HTTP request body cap */
const MAX_REQUEST_BODY = 1024 * 1024
/** HTTP response read cap */
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 20_000
const MAX_TIMEOUT_MS = 60_000
/** Per-plugin private files/ directory total cap and per-file cap */
const FILES_MAX_BYTES = 20 * 1024 * 1024
const FILE_MAX_BYTES = 5 * 1024 * 1024
/** Validity window of the user-selected handle; expired handles must be re-selected, keeping arbitrary-path access from lingering */
const HANDLE_TTL_MS = 30 * 60 * 1000
const MAX_HANDLES_PER_PLUGIN = 32

/** Hop-by-hop headers / those decided by fetch itself; plugins may not override them */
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

/** Stream-read up to the cap; do not arrayBuffer() first and then truncate — large responses would exhaust memory first */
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
  if (!key) throw new Error(t('KV key cannot be empty'))
  if (key.length > MAX_KEY_LENGTH) throw new Error(t('KV key is too long (max {0} characters)', MAX_KEY_LENGTH))
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    throw new Error(t('Invalid KV key: {0}', key))
  }
  return key
}

async function readKv(id: unknown): Promise<Record<string, unknown>> {
  const file = kvFileOf(id)
  if (!file) throw new Error(t('Invalid plugin id'))
  let text = ''
  try {
    text = await fsp.readFile(file, 'utf-8')
    const raw = JSON.parse(text) as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  } catch (err) {
    // First run, no file yet: empty KV. A broken file errors out directly; it must not silently be treated as an empty table and overwrite the original data.
    if (typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT') return {}
    // Exception: old concurrent writes left files with "complete object + trailing garbage". If recoverable above, recover first,
    // the next kvSet atomically rewrites this object into valid JSON; if unrecoverable, still error as corrupted.
    if (err instanceof SyntaxError) {
      const salvaged = salvageJsonObject(text)
      if (salvaged) {
        console.warn('[plugin:kv] Restored data from kv.json with trailing garbage; the file will be fixed on the next write')
        return salvaged
      }
    }
    throw new Error(t('The KV file is corrupted: {0}', errText(err)))
  }
}

async function writeKv(id: unknown, values: Record<string, unknown>): Promise<void> {
  const file = kvFileOf(id)
  if (!file) throw new Error(t('Invalid plugin id'))
  const text = JSON.stringify(values)
  if (Buffer.byteLength(text, 'utf-8') > MAX_KV_BYTES) {
    throw new Error(t('KV exceeds the {0} MB limit; use data.jsonl instead', Math.round(MAX_KV_BYTES / 1024 / 1024)))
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
 * KV writes for the same plugin — "read whole → change one key → atomic replace" — must be serialized.
 * Two concurrent writes share kv.json.tmp: the earlier one renames it away, and the later one gets
 * ENOENT. The queue keys only by plugin id; different plugins still run in parallel.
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
    return { ok: false, error: t('http.request expects a request object') }
  }
  const req = raw as PluginHttpRequest
  const target = typeof req.url === 'string' ? req.url.trim() : ''
  if (!/^https?:\/\//i.test(target)) {
    return { ok: false, error: t('Only http(s) URLs are supported') }
  }
  const method = (typeof req.method === 'string' ? req.method.trim().toUpperCase() : 'GET') as string
  if (!METHODS.has(method)) return { ok: false, error: t('Unsupported request method: {0}', method) }
  const body = typeof req.body === 'string' ? req.body : ''
  if (Buffer.byteLength(body, 'utf-8') > MAX_REQUEST_BODY) {
    return { ok: false, error: t('Request body exceeds the {0} MB limit', Math.round(MAX_REQUEST_BODY / 1024 / 1024)) }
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
    if (ac.signal.aborted) return { ok: false, error: t('Request timed out ({0} s): {1}', Math.round(timeout / 1000), errText(err)) }
    return { ok: false, error: errText(err) }
  } finally {
    clearTimeout(timer)
  }
}

/* ---------- Plugin private files directory ---------- */

function filesRootOf(id: unknown): string {
  const dir = pluginDirOf(id)
  if (!dir) throw new Error(t('Invalid plugin id'))
  return path.join(dir, 'files')
}

/** Relative paths are allowed inside files/ only; empty string means the root directory */
function cleanRelPath(raw: unknown): string {
  const rel = typeof raw === 'string' ? raw.replace(/\\/g, '/').trim() : ''
  if (rel.startsWith('/') || /^[a-zA-Z]:/.test(rel)) throw new Error(t('File paths must be relative'))
  const parts = rel.split('/').filter((part) => part && part !== '.')
  if (parts.some((part) => part === '..')) throw new Error(t('File paths cannot leave the plugin folder'))
  return parts.join('/')
}

async function realInside(root: string, full: string): Promise<void> {
  const resolvedRoot = await fsp.realpath(root)
  try {
    const resolved = await fsp.realpath(full)
    if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
      throw new Error(t('File paths cannot leave the plugin folder'))
    }
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT') return
    throw err
  }
}

/** The files/ root must be a real directory; refuse outright if the user replaced it with a symlink, so the whole tree does not land outside the disk. */
async function ensureFilesRoot(root: string): Promise<void> {
  await fsp.mkdir(root, { recursive: true })
  const stat = await fsp.lstat(root)
  if (stat.isSymbolicLink()) throw new Error(t('The plugin folder cannot be a symlink'))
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
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error(t('File paths cannot leave the plugin folder'))
  if (checkFinal) await realInside(root, full)
  return { root, full, rel }
}

/**
 * The target may not exist yet (new file / new directory): walk up from it to the nearest existing
 * ancestor, and use realpath to confirm the ancestor is still inside files/. This way a write under
 * `files/link -> /outside` is blocked before mkdir, rather than creating a directory outside the
 * disk first and erroring afterward.
 */
async function existingAncestorInside(root: string, target: string): Promise<void> {
  const resolvedRoot = await fsp.realpath(root)
  let probe = target
  while (true) {
    try {
      const resolved = await fsp.realpath(probe)
      if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
        throw new Error(t('File paths cannot leave the plugin folder'))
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
  throw new Error(t('File paths cannot leave the plugin folder'))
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
    if (!stat.isFile()) throw new Error(t('Not a file'))
    if (stat.size > FILE_MAX_BYTES) throw new Error(t('The file exceeds the {0} MB limit', Math.round(FILE_MAX_BYTES / 1024 / 1024)))
    return { ok: true, text: await fsp.readFile(full, 'utf-8') }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/** Write a temp file in the same directory first, then rename, avoiding a half-written body on interruption. */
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
    if (typeof text !== 'string') throw new Error(t('File content must be a string'))
    const bytes = Buffer.byteLength(text, 'utf-8')
    if (bytes > FILE_MAX_BYTES) throw new Error(t('The file exceeds the {0} MB limit', Math.round(FILE_MAX_BYTES / 1024 / 1024)))
    const { root, full, rel: pathRel } = await resolveFilesPath(id, rel)
    if (!pathRel) throw new Error(t('Cannot write to the plugin root'))
    const used = await dirBytes(root)
    let previous = 0
    try {
      previous = (await fsp.stat(full)).size
    } catch {}
    if (used - previous + bytes > FILES_MAX_BYTES) {
      throw new Error(t('The plugin files folder exceeds the {0} MB limit', Math.round(FILES_MAX_BYTES / 1024 / 1024)))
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
    // Re-confirm after creation: a symlink appearing in the parent chain only after the check does not count as success.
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
    // The final target may be "a symlink pointing outside the disk": it itself still lies inside files/,
    // deleting the link is allowed; realpath target validation applies only when recursively deleting a real directory.
    const { root, full, rel: pathRel } = await resolveFilesPath(id, rel, true, false)
    if (!pathRel) throw new Error(t('Cannot delete the plugin root'))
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

/* ---------- User pick / save file: token capability handle ---------- */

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
    if (!pluginDirOf(pluginId)) throw new Error(t('Invalid plugin id'))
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
      if (handlesOf(pluginId).length >= MAX_HANDLES_PER_PLUGIN) throw new Error(t('Too many unreleased file handles; call release() first'))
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
  if (!record || record.pluginId !== id) throw new Error(t('The file handle is invalid or expired'))
  return record
}

async function filesHandleRead(id: unknown, token: unknown): Promise<PluginFilesTextResult> {
  try {
    const record = handleOf(id, token)
    const stat = await fsp.stat(record.path)
    if (!stat.isFile()) throw new Error(t('Not a file'))
    if (stat.size > FILE_MAX_BYTES) throw new Error(t('The file exceeds the {0} MB limit', Math.round(FILE_MAX_BYTES / 1024 / 1024)))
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
    if (typeof text !== 'string') throw new Error(t('File content must be a string'))
    if (Buffer.byteLength(text, 'utf-8') > FILE_MAX_BYTES) {
      throw new Error(t('The file exceeds the {0} MB limit', Math.round(FILE_MAX_BYTES / 1024 / 1024)))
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
    if (typeof text !== 'string') throw new Error(t('Clipboard content must be a string'))
    clipboard.writeText(text)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/** Registered before app ready; same rule as registerPluginIpc. */
export function registerPluginExtrasIpc(): void {
  rpcMain.handle('plugins:kvGet', (_e, id: unknown, key: unknown) => kvGet(id, key))
  rpcMain.handle('plugins:kvSet', (_e, id: unknown, key: unknown, value: unknown) => kvSet(id, key, value))
  rpcMain.handle('plugins:kvDelete', (_e, id: unknown, key: unknown) => kvDelete(id, key))
  rpcMain.handle('plugins:kvKeys', (_e, id: unknown) => kvKeys(id))
  rpcMain.handle('plugins:http', (_e, req: unknown) => pluginHttp(req))
  rpcMain.handle('plugins:filesHome', (_e, id: unknown) => filesHome(id))
  rpcMain.handle('plugins:filesList', (_e, id: unknown, rel: unknown) => filesList(id, rel))
  rpcMain.handle('plugins:filesRead', (_e, id: unknown, rel: unknown) => filesRead(id, rel))
  rpcMain.handle('plugins:filesWrite', (_e, id: unknown, rel: unknown, text: unknown) => filesWrite(id, rel, text))
  rpcMain.handle('plugins:filesMkdir', (_e, id: unknown, rel: unknown) => filesMkdir(id, rel))
  rpcMain.handle('plugins:filesRemove', (_e, id: unknown, rel: unknown, recursive: unknown) =>
    filesRemove(id, rel, recursive),
  )
  rpcMain.handle('plugins:filesPick', (_e, id: unknown, opts: unknown) => filesPick(id, opts))
  rpcMain.handle('plugins:filesHandleRead', (_e, id: unknown, token: unknown) => filesHandleRead(id, token))
  rpcMain.handle('plugins:filesHandleWrite', (_e, id: unknown, token: unknown, text: unknown) =>
    filesHandleWrite(id, token, text),
  )
  rpcMain.handle('plugins:filesHandleStat', (_e, id: unknown, token: unknown) => filesHandleStat(id, token))
  rpcMain.handle('plugins:filesHandleRelease', (_e, id: unknown, token: unknown) => filesHandleRelease(id, token))
  rpcMain.handle('plugins:clipboardWrite', (_e, text: unknown) => clipboardWrite(text))
}
