/**
 * Real filesystem operation implementation (base.files.*).
 * Supports read/write, editing, attribute queries, and directory management for any file type within
 * the approved allowlist scope.
 */
import fsp from 'node:fs/promises'
import fs from 'node:fs'
import path from 'node:path'
import { currentRoot } from '../storage'

/**
 * Path normalization (the permission surface was removed entirely: on 2026-12-02 the user required
 * file read/write to be fully opened up). Absolute paths resolve as-is; relative paths resolve against
 * the current user root — there is no allowlist or out-of-bounds rejection anymore.
 */
function resolveAnyPath(rawPath: unknown): string {
  const raw = String(rawPath ?? '').trim()
  return path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(currentRoot(), raw)
}
import type {
  BaseFileEditResult,
  BaseFileListResult,
  BaseFileOpResult,
  BaseFileReadResult,
  BaseFileStatResult,
  BaseFileWriteResult,
} from '../../shared/ipc'

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/**
 * base.files.read: read a file at a real path; supports various formats (text or binary base64), and
 * partial reads.
 */
export async function baseFileRead(
  rawPath: unknown,
  opts?:
    | 'utf8'
    | 'base64'
    | 'binary'
    | {
        encoding?: 'utf8' | 'base64' | 'binary'
        maxBytes?: number
        offset?: number
      },
): Promise<BaseFileReadResult> {
  const perm = { normalized: resolveAnyPath(rawPath) }

  try {
    const stat = await fsp.stat(perm.normalized)
    if (!stat.isFile()) return { ok: false, error: 'The target path is not a file' }

    const options = typeof opts === 'string' ? { encoding: opts } : opts || {}
    const encoding = options.encoding || 'utf8'
    if (options.encoding && !['utf8', 'utf-8', 'base64', 'binary'].includes(options.encoding)) {
      return { ok: false, error: `Unsupported read encoding "${options.encoding}"; only utf8, base64, binary are supported` }
    }

    const offset = typeof options.offset === 'number' ? Math.max(0, options.offset) : 0
    const hasSlice = typeof options.offset === 'number' || typeof options.maxBytes === 'number'
    const sliceLimit = typeof options.maxBytes === 'number' ? Math.max(0, options.maxBytes) : 30 * 1024 * 1024

    if (!hasSlice && stat.size > sliceLimit) {
      return { ok: false, error: `File size (${stat.size} bytes) exceeds the single-read limit (${sliceLimit} bytes); pass { offset, maxBytes } to read in chunks` }
    }

    if (encoding === 'base64' || encoding === 'binary') {
      const buf = await fsp.readFile(perm.normalized)
      const slicedBuf = hasSlice ? buf.subarray(offset, offset + sliceLimit) : buf
      const content = encoding === 'binary' ? slicedBuf.toString('binary') : slicedBuf.toString('base64')
      return {
        ok: true,
        content,
        encoding,
        size: stat.size,
        sizeBytes: stat.size,
        chars: content.length,
      }
    }

    // Try text read by default; fall back gracefully on unparseable binary
    try {
      const fullText = await fsp.readFile(perm.normalized, 'utf-8')
      const text = hasSlice ? fullText.slice(offset, offset + sliceLimit) : fullText
      return {
        ok: true,
        content: text,
        encoding: 'utf8',
        size: stat.size,
        sizeBytes: stat.size,
        chars: text.length,
        totalChars: fullText.length,
      }
    } catch {
      const buf = await fsp.readFile(perm.normalized)
      const slicedBuf = hasSlice ? buf.subarray(offset, offset + sliceLimit) : buf
      return {
        ok: true,
        content: slicedBuf.toString('base64'),
        encoding: 'base64',
        size: stat.size,
        sizeBytes: stat.size,
        chars: slicedBuf.length,
      }
    }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/**
 * base.files.write: write a file at a real path; parent directories and the file are created
 * recursively if missing.
 */
export async function baseFileWrite(
  rawPath: unknown,
  content: unknown,
  opts?: { encoding?: 'utf8' | 'base64'; overwrite?: boolean },
): Promise<BaseFileWriteResult> {
  const perm = { normalized: resolveAnyPath(rawPath) }

  try {
    await fsp.mkdir(path.dirname(perm.normalized), { recursive: true })

    if (content === undefined || content === null) {
      return { ok: false, error: 'files.write content cannot be empty (undefined/null)' }
    }

    const encoding = opts?.encoding || 'utf8'
    if (opts?.encoding && !['utf8', 'utf-8', 'base64'].includes(opts.encoding)) {
      return { ok: false, error: `Unsupported write encoding "${opts.encoding}"; only utf8, base64 are supported` }
    }
    const rawStr =
      typeof content === 'string'
        ? content
        : typeof content === 'object'
          ? JSON.stringify(content, null, 2)
          : String(content)

    if (encoding === 'base64') {
      const buf = Buffer.from(rawStr, 'base64')
      await fsp.writeFile(perm.normalized, buf)
      return { ok: true, path: perm.normalized, bytesWritten: buf.length }
    }

    await fsp.writeFile(perm.normalized, rawStr, 'utf-8')
    return { ok: true, path: perm.normalized, bytesWritten: Buffer.byteLength(rawStr, 'utf-8') }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/**
 * base.files.edit: modify an existing file; supports string replacement, multiple edits, append /
 * insert, or whole-file replacement.
 */
export async function baseFileEdit(
  rawPath: unknown,
  opts?: {
    replace?: { target?: string; replacement?: string; old?: string; new?: string; search?: string; find?: string; replace?: string; all?: boolean }
    edits?: Array<{
      target?: string
      replacement?: string
      old?: string
      new?: string
      search?: string
      find?: string
      replace?: string
      append?: string
      prepend?: string
      insert?: string
      after?: string
      before?: string
      all?: boolean
      [k: string]: unknown
    }>
    content?: string
    append?: string
    prepend?: string
    start?: number
    end?: number
  },
): Promise<BaseFileEditResult> {
  const perm = { normalized: resolveAnyPath(rawPath) }

  try {
    const exists = fs.existsSync(perm.normalized)
    if (!exists) return { ok: false, error: `File does not exist: ${perm.normalized}` }

    const original = await fsp.readFile(perm.normalized, 'utf-8')
    let nextContent = original

    if (Array.isArray(opts?.edits) && opts.edits.length > 0) {
      let matchedAny = false
      for (const edit of opts.edits) {
        const target = edit.target ?? edit.old ?? edit.search ?? edit.find ?? ''
        const replacement = edit.replacement ?? edit.new ?? edit.replace ?? ''
        const appendText = typeof edit.append === 'string' ? edit.append : undefined
        const prependText = typeof edit.prepend === 'string' ? edit.prepend : undefined
        const insertText = typeof edit.insert === 'string' ? edit.insert : undefined

        if (appendText !== undefined) {
          nextContent = nextContent + appendText
          matchedAny = true
        } else if (prependText !== undefined) {
          nextContent = prependText + nextContent
          matchedAny = true
        } else if (insertText !== undefined) {
          if (edit.after && nextContent.includes(edit.after)) {
            const idx = nextContent.indexOf(edit.after) + edit.after.length
            nextContent = nextContent.slice(0, idx) + insertText + nextContent.slice(idx)
            matchedAny = true
          } else if (edit.before && nextContent.includes(edit.before)) {
            const idx = nextContent.indexOf(edit.before)
            nextContent = nextContent.slice(0, idx) + insertText + nextContent.slice(idx)
            matchedAny = true
          } else {
            return {
              ok: false,
              error: `The insert operation could not locate its anchor "${edit.after || edit.before || ''}"`,
            }
          }
        } else if (target) {
          if (nextContent.includes(target)) {
            matchedAny = true
            if (edit.all) {
              nextContent = nextContent.split(target).join(replacement)
            } else {
              nextContent = nextContent.replace(target, replacement)
            }
          }
        } else {
          return {
            ok: false,
            error: `The edits entry has no valid edit key (unrecognized keys: ${Object.keys(edit).join(', ')}). Supported keys: { target/old/search/find, replacement/new }, { append }, { prepend }, { insert, after/before }`,
          }
        }
      }
      if (!matchedAny) {
        return { ok: false, error: 'No target fragment to replace was matched; check the original text.' }
      }
    } else if (opts?.replace) {
      const target = opts.replace.target ?? opts.replace.old ?? opts.replace.search ?? opts.replace.find ?? ''
      const replacement = opts.replace.replacement ?? opts.replace.new ?? opts.replace.replace ?? ''
      const all = opts.replace.all
      if (!target) {
        return { ok: false, error: 'No target text specified: target / old / search / find' }
      }
      if (!nextContent.includes(target)) {
        return { ok: false, error: `Target text not matched: "${target.slice(0, 50)}"; check the original file content.` }
      }
      if (all) {
        nextContent = original.split(target).join(replacement)
      } else {
        nextContent = original.replace(target, replacement)
      }
    } else if (typeof opts?.append === 'string') {
      nextContent = original + opts.append
    } else if (typeof opts?.prepend === 'string') {
      nextContent = opts.prepend + original
    } else if (typeof opts?.start === 'number' && typeof opts?.end === 'number' && typeof opts?.content === 'string') {
      nextContent = original.slice(0, opts.start) + opts.content + original.slice(opts.end)
    } else if (typeof opts?.content === 'string') {
      nextContent = opts.content
    } else {
      return { ok: false, error: 'No valid edit parameters provided (one of replace, edits, append, prepend, or content is required)' }
    }

    await fsp.writeFile(perm.normalized, nextContent, 'utf-8')
    return { ok: true, path: perm.normalized, modified: nextContent !== original }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/**
 * base.files.list: list all files/directories under a path with basic metadata.
 */
export async function baseFileList(rawPath: unknown, opts?: { trusted?: boolean }): Promise<BaseFileListResult & { items?: unknown[] }> {
  let normalized = ''
  if (opts?.trusted) {
    const raw = String(rawPath ?? '').trim()
    normalized = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(currentRoot(), raw)
  } else {
    const perm = { normalized: resolveAnyPath(rawPath) }
      normalized = perm.normalized
  }

  try {
    const dirents = await fsp.readdir(normalized, { withFileTypes: true })
    const entries = await Promise.all(
      dirents.map(async (d) => {
        let size = 0
        let mtimeMs = 0
        try {
          const s = await fsp.stat(path.join(normalized, d.name))
          size = s.size
          mtimeMs = s.mtimeMs
        } catch {
          // Ignore a single permission or missing-entry failure
        }
        return {
          name: d.name,
          isDirectory: d.isDirectory(),
          isFile: d.isFile(),
          size,
          mtimeMs,
        }
      }),
    )

    return { ok: true, path: normalized, entries, items: entries, exists: true }
  } catch (err) {
    // A fresh goal's @files directory may not exist yet: listing it is an empty
    // directory, not an error; callers (and the model) then know to write and let write create it.
    if ((err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
      return { ok: true, path: normalized, entries: [], exists: false }
    }
    return { ok: false, error: errText(err) }
  }
}

/**
 * base.files.stat: detailed info about a file (existence, size, mtime, etc.).
 */
export async function baseFileStat(rawPath: unknown, opts?: { trusted?: boolean }): Promise<BaseFileStatResult> {
  let normalized = ''
  if (opts?.trusted) {
    const raw = String(rawPath ?? '').trim()
    normalized = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(currentRoot(), raw)
  } else {
    const perm = { normalized: resolveAnyPath(rawPath) }
      normalized = perm.normalized
  }

  try {
    const s = await fsp.stat(normalized)
    return {
      ok: true,
      exists: true,
      stat: {
        exists: true,
        isDirectory: s.isDirectory(),
        isFile: s.isFile(),
        size: s.size,
        mtimeMs: s.mtimeMs,
        ctimeMs: s.ctimeMs,
      },
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        ok: true,
        exists: false,
        stat: {
          exists: false,
          isDirectory: false,
          isFile: false,
          size: 0,
          mtimeMs: 0,
          ctimeMs: 0,
        },
      }
    }
    return { ok: false, error: errText(err) }
  }
}

/** base.files.mkdir: create a directory */
export async function baseFileMkdir(rawPath: unknown): Promise<BaseFileOpResult> {
  const perm = { normalized: resolveAnyPath(rawPath) }

  try {
    await fsp.mkdir(perm.normalized, { recursive: true })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/** base.files.copy: copy a file or directory */
export async function baseFileCopy(
  rawFrom: unknown,
  rawTo: unknown,
  opts?: { overwrite?: boolean },
): Promise<BaseFileOpResult> {
  const pFrom = { normalized: resolveAnyPath(rawFrom) }

  const pTo = { normalized: resolveAnyPath(rawTo) }

  try {
    await fsp.mkdir(path.dirname(pTo.normalized), { recursive: true })
    await fsp.cp(pFrom.normalized, pTo.normalized, {
      recursive: true,
      force: opts?.overwrite !== false,
    })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/** base.files.move: move or rename a file or directory */
export async function baseFileMove(rawFrom: unknown, rawTo: unknown): Promise<BaseFileOpResult> {
  const pFrom = { normalized: resolveAnyPath(rawFrom) }

  const pTo = { normalized: resolveAnyPath(rawTo) }

  try {
    await fsp.mkdir(path.dirname(pTo.normalized), { recursive: true })
    await fsp.rename(pFrom.normalized, pTo.normalized)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/** base.files.delete: delete a file or directory */
export async function baseFileDelete(rawPath: unknown): Promise<BaseFileOpResult> {
  const perm = { normalized: resolveAnyPath(rawPath) }

  try {
    const exists = fs.existsSync(perm.normalized)
    if (!exists) {
      return { ok: false, error: `Target does not exist, cannot delete: ${perm.normalized}` }
    }
    await fsp.rm(perm.normalized, { recursive: true, force: true })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}
