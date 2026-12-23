/**
 * Read-only built-in virtual directory `@unyra`.
 *
 * The directory is packed from `builtin/unyra/**` at build time (see
 * `scripts/build-builtin-vfs.mjs`) into `src/generated/builtinFiles.ts`; there is no
 * filesystem access and no runtime mutation. The execute API (`api.files.*`) reads, lists
 * and stats this VFS just like external files, while every mutating operation is rejected.
 */
import type {
  BaseFileEntry,
  BaseFileListResult,
  BaseFileReadResult,
  BaseFileStat,
  BaseFileStatResult,
} from '../../shared/ipc/fs'
import { BUILTIN_VIRTUAL_FILES } from '../generated/builtinFiles'

export const BUILTIN_ALIAS = '@unyra'
export const BUILTIN_READONLY_ERROR = 'Built-in virtual directory @unyra is read-only'
export const BUILTIN_INVALID_PATH_ERROR = 'Invalid built-in virtual path: path escapes or malformed'

export interface BuiltinPath {
  /** Canonical path with the alias, e.g. `@unyra/skills/process-feedback/SKILL.md` or `@unyra/agents/tutor/skills/workflow-teach-node/SKILL.md` */
  path: string
  /** Path relative to the @unyra root (empty string for the root itself) */
  rel: string
}

const fileContents = new Map<string, string>()
const fileBytes = new Map<string, Uint8Array>()
const dirs = new Set<string>([''])
const children = new Map<string, Set<string>>()

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function addChild(dir: string, name: string): void {
  let set = children.get(dir)
  if (!set) {
    set = new Set()
    children.set(dir, set)
  }
  set.add(name)
}

for (const record of BUILTIN_VIRTUAL_FILES) {
  const rel = record.rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!rel) continue
  fileContents.set(rel, record.content)
  fileBytes.set(rel, encoder.encode(record.content))
  const segs = rel.split('/')
  for (let i = 0; i < segs.length; i += 1) {
    const parent = segs.slice(0, i).join('/')
    const child = segs[i]
    addChild(parent, child)
    const full = segs.slice(0, i + 1).join('/')
    if (i < segs.length - 1) dirs.add(full)
  }
}

/** Whether a raw agent path targets the built-in virtual directory (including malformed subpaths) */
export function isBuiltinRawPath(raw: string): boolean {
  const p = raw.trim().replace(/\\/g, '/')
  const lower = p.toLowerCase()
  return lower === BUILTIN_ALIAS || lower.startsWith(BUILTIN_ALIAS + '/')
}

/** Parse a raw path matched by `isBuiltinRawPath` into a canonical virtual path */
export function resolveBuiltinPath(raw: string): { ok: true; value: BuiltinPath } | { ok: false; error: string } {
  const p = raw.trim().replace(/\\/g, '/')
  if (!isBuiltinRawPath(p)) return { ok: false, error: BUILTIN_INVALID_PATH_ERROR }
  const rest = p.slice(BUILTIN_ALIAS.length).replace(/^\/+|\/+$/g, '')
  const segs = rest ? rest.split('/') : []
  if (segs.some((seg) => !seg || seg === '.' || seg === '..')) {
    return { ok: false, error: BUILTIN_INVALID_PATH_ERROR }
  }
  const rel = segs.join('/')
  return { ok: true, value: { rel, path: rel ? `${BUILTIN_ALIAS}/${rel}` : BUILTIN_ALIAS } }
}

/** Internal synchronous read by relative path (for built-in metadata such as skill files) */
export function builtinFileContent(rel: string): string | null {
  const key = rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  return fileContents.get(key) ?? null
}

export function isBuiltinDir(rel: string): boolean {
  return dirs.has(rel.replace(/^\/+|\/+$/g, ''))
}

export function isBuiltinFile(rel: string): boolean {
  return fileContents.has(rel.replace(/^\/+|\/+$/g, ''))
}

function utf8ToBinary(bytes: Uint8Array): string {
  let out = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return out
}

export function builtinList(raw: string): BaseFileListResult {
  const parsed = resolveBuiltinPath(raw)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const rel = parsed.value.rel
  if (!dirs.has(rel)) {
    return { ok: true, path: parsed.value.path, entries: [], exists: false }
  }
  const names = [...(children.get(rel) ?? [])].sort((a, b) => a.localeCompare(b, 'en'))
  const entries: BaseFileEntry[] = names.map((name) => {
    const childRel = rel ? `${rel}/${name}` : name
    const isDir = dirs.has(childRel)
    const bytes = fileBytes.get(childRel)
    return {
      name,
      isDirectory: isDir,
      isFile: !isDir,
      size: isDir ? 0 : (bytes?.length ?? 0),
      mtimeMs: 0,
    }
  })
  entries.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name, 'en'))
  return { ok: true, path: parsed.value.path, entries, exists: true }
}

export function builtinStat(raw: string): BaseFileStatResult {
  const parsed = resolveBuiltinPath(raw)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const rel = parsed.value.rel
  const isDir = dirs.has(rel)
  const bytes = fileBytes.get(rel)
  const isFile = !isDir && !!bytes
  const stat: BaseFileStat = {
    exists: isDir || isFile,
    isDirectory: isDir,
    isFile,
    size: isFile ? (bytes?.length ?? 0) : 0,
    mtimeMs: 0,
    ctimeMs: 0,
  }
  return { ok: true, stat }
}

export interface BuiltinReadOptions {
  encoding?: 'utf8' | 'base64' | 'binary'
  offset?: number
  maxBytes?: number
}

export function builtinRead(raw: string, opts: BuiltinReadOptions = {}): BaseFileReadResult {
  const parsed = resolveBuiltinPath(raw)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const rel = parsed.value.rel
  if (dirs.has(rel)) return { ok: false, error: `EISDIR: illegal operation on a directory, read '${parsed.value.path}'` }
  const fullText = fileContents.get(rel)
  const fullBytes = fileBytes.get(rel)
  if (fullText === undefined || !fullBytes) {
    return { ok: false, error: `ENOENT: no such file or directory, open '${parsed.value.path}'` }
  }

  const encoding = opts.encoding === 'base64' || opts.encoding === 'binary' ? opts.encoding : 'utf8'
  const offset = typeof opts.offset === 'number' ? Math.max(0, opts.offset) : 0
  const hasSlice = typeof opts.offset === 'number' || typeof opts.maxBytes === 'number'
  const sliceLimit = typeof opts.maxBytes === 'number' ? Math.max(0, opts.maxBytes) : 30 * 1024 * 1024

  if (encoding === 'base64' || encoding === 'binary') {
    const sliced = hasSlice ? fullBytes.subarray(offset, offset + sliceLimit) : fullBytes
    const content = encoding === 'binary' ? utf8ToBinary(sliced) : btoa(utf8ToBinary(sliced))
    return {
      ok: true,
      content,
      encoding,
      size: fullBytes.length,
      sizeBytes: fullBytes.length,
      chars: content.length,
    }
  }

  const text = hasSlice ? fullText.slice(offset, offset + sliceLimit) : fullText
  return {
    ok: true,
    content: text,
    encoding: 'utf8',
    size: fullBytes.length,
    sizeBytes: fullBytes.length,
    chars: text.length,
    totalChars: fullText.length,
  }
}

/** Decode a built-in file as UTF-8 text (helper for internal consumers) */
export function builtinUtf8(rel: string): string | null {
  return builtinFileContent(rel)
}

/** Built-in directory is mounted from data, decode helper kept here to avoid Buffer dependency in renderer tests */
export function decodeBuiltinBase64(base64: string): Uint8Array {
  const bin = atob(base64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
  return out
}

export function decodeBuiltinText(bytes: Uint8Array): string {
  return decoder.decode(bytes)
}