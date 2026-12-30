/**
 * What this file owns: api assembly for the real filesystem (files.*) — read/write/edit,
 * list, create/delete, and move/copy, all via the host native bridge (see getNativeFiles in
 * api/native.ts).
 *
 * **The permission surface was removed wholesale (user 2026-12-02)**: previously
 * dataPaths' classifyDataPath / filesAccessError would block "app data" and only allow
 * workspace/static plus externally user-approved directories, with checkPathPermission
 * re-checking on the main process side. Read/write is now fully open: after path resolution,
 * direct IO. To read or write app data, use the matching group's api yourself (node data via
 * node, shared hand-off data via relay…), but files.* no longer blocks you — blocking only forces
 * the model to detour, costing an extra round for nothing.
 *
 * The two that remain are **data integrity**, not permission: system core state such as
 * chat.json must not be written directly by a script (the host manages it itself); the
 * syncFileToStore double-write after files.write/edit persist succeeds (rooting out A2,
 * body overwritten by an empty Store) and the vfsBus external-change notification.
 */
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import { vfsBus } from '../../../vfs'
import { userAbsPath, userAbsPrefix } from '../../../lib/storage'
import { resolveAliasUserRel } from '../../../learn/pathAliases'
import {
  BUILTIN_READONLY_ERROR,
  builtinList,
  builtinRead,
  builtinStat,
  isBuiltinRawPath,
  resolveBuiltinPath,
} from '../../builtinVfs'
import { getNativeFiles } from './native'
import { composeImagePdf } from '../../../lib/pdf/imagePdf'
import { syncGoalFilesManifestForWrite } from '../../../learn/v4/fileOps'
import { validateFileContent, type FileContentValidation } from '../../../learn/fileContent/validators'
import type { FileContentSpecId } from '../../../learn/fileContent/specs'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'

/** The v2-era "notes/" shortcut paths were retired in Phase 2 (body goes only through api.node.*) */
const legacyNotePrefix = (raw: string): boolean => /^notes\//.test(raw.trim().replace(/\\/g, '/'))

/** Bytes to base64 (assembled in chunks, avoiding large files blowing up String.fromCharCode's argument table) */
function toBase64(bytes: Uint8Array): string {
  let out = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(out)
}

/** base64 to bytes; chunked to avoid a large image blowing up String.fromCharCode's argument table */
function fromBase64(base64: string): Uint8Array {
  const bin = atob(base64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const LEGACY_NOTE_HINT =
  'Legacy "Notes/…" / "notes/…" shortcut paths are retired: notes are now file nodes; use api.node.search to find the file node, or read/write @files/… directly'

/** Content-generation spec inferred from the target extension (same set the canvas registers) */
function contentSpecIdOfPath(p: string, content: string): FileContentSpecId | null {
  const norm = p.split('?')[0].split('#')[0].replace(/\\/g, '/').toLowerCase()
  if (norm.endsWith('.exam.xml')) return 'exam'
  if (norm.endsWith('.lesson.xml')) return 'classroom'
  if (norm.endsWith('.sdoc.html')) return 'superdoc'
  if (/\.html?$/.test(norm) && /unyra-viewer/i.test(content)) return 'superdoc'
  return null
}

/** Post-write format self-check is returned on the files.write / files.edit receipt, not as a separate api */
function validateWrittenContent(p: string, content: string, encoding: 'utf8' | 'base64' = 'utf8'): FileContentValidation | undefined {
  if (encoding !== 'utf8') return undefined
  const specId = contentSpecIdOfPath(p, content)
  if (!specId) return undefined
  return validateFileContent(specId, content)
}

/** Real filesystem domain: files.read/write/edit/list/stat/mkdir/copy/move/delete (+ files.download in the workspace group) */
export function installFilesModule(ctx: ApiModuleContext): void {
  const { api, log } = ctx
  const pathsCtx = ctx.service<NonNullable<SandboxOptions['paths']>>('paths')
  const nodes = ctx.service<NonNullable<SandboxOptions['nodes']>>('nodes')
  const docPath = ctx.service<NonNullable<SandboxOptions['docPath']>>('docPath')
  const fileSync = ctx.service<NonNullable<SandboxOptions['fileSync']>>('fileSync')
  const resolveDoc = (raw: string) => {
    const fn = ctx.service<NonNullable<SandboxOptions['resolveDoc']>>('resolveDoc')
    if (!fn) return { ok: false as const, message: 'Host did not provide doc resolution this round' }
    return fn(raw)
  }

  // Base system real filesystem and controlled system process (files.* / process.*) — the process channel is in api/process.ts

  /**
   * Map a relative path passed by the Agent to the active user's scope root directory.
   * Fully resolves the data-contract path mismatch (A3) and prevents leaking the app root's
   * private files (C5).
   */
  const resolveSandboxedPath = (raw: string): string => {
    let p = raw.trim().replace(/\\/g, '/')
    if (!p || p === '.') {
      return userAbsPrefix()?.replace(/\\/g, '/') ?? p
    }

    // Absolute paths (Windows drive letter like C:/ or POSIX absolute path) pass through verbatim, for whitelist validation
    if (/^[A-Za-z]:\//.test(p) || p.startsWith('/')) {
      return p
    }
    // Built-in virtual directory: handled before path resolution, always read-only
    if (isBuiltinRawPath(p)) {
      throw new Error(BUILTIN_READONLY_ERROR)
    }
    // Relative aliases: @files/… / @goal/… (legacy @workspace/… canonicalizes to @files/…)
    if (p.startsWith('@')) {
      const paths = pathsCtx?.()
      const rel = resolveAliasUserRel(p, { goalId: paths?.goalId ?? null })
      if (rel) {
        const abs = userAbsPath(rel)
        if (abs) return abs.replace(/\\/g, '/')
      }
      // An unknown @alias must fail loudly: falling through to userAbsPath would create
      // garbage directories such as users/<uid>/@workspace/.
      throw new Error(`Unknown path alias: ${p}; use @files/…`)
    }
    // A path explicitly starting with users/ already carries the relative-root prefix
    if (p.startsWith('users/')) {
      return p
    }
    // The skills directory was trimmed away with the capability plane; skills/ no longer gets files' special mapping
    // Relative paths (docs/..., workflows/..., stats/..., tmp/...) all resolve to absolute paths under the current user directory
    const abs = userAbsPath(p)
    return abs ? abs.replace(/\\/g, '/') : p
  }

  /**
   * After a successful persist, sync the body back into the in-memory store (rooting out A2:
   * body cleared by the UI's empty Store).
   *
   * Since Phase 2 there is no docOps: body write-back always goes to the `learn/v4` node
   * operators — teaching documents / notes use `nodes.writeDoc`. Old `.outline.json` files
   * went away with outline nodes and are ignored on write.
   */
  const syncFileToStore = (filePath: string, content?: string) => {
    if (typeof content !== 'string') return
    try {
      const norm = filePath.replace(/\\/g, '/')
      const matchDoc = norm.match(/(?:^|\/)docs\/(.+)$/)
      if (!matchDoc) return
      const relDoc = matchDoc[1]
      if (!relDoc.endsWith('.md')) return

      const noteMatch = relDoc.match(/(?:^|\/)([^/]+)\.notes\/([^/]+)\.md$/)
      if (noteMatch) {
        const nodeTarget = noteMatch[1]
        const noteName = noteMatch[2]
        const resolved = resolveDoc(nodeTarget)
        if (resolved.ok) nodes?.writeDoc(resolved.ref.id, 'note', noteName, content)
        return
      }

      const cleanTarget = relDoc.replace(/\.md$/, '')
      const resolved = resolveDoc(cleanTarget)
      if (!resolved.ok) return
      const nodeId = resolved.ref.id
      const kind = resolved.ref.kind === 'note' ? 'note' : 'teaching'
      nodes?.writeDoc(nodeId, kind, resolved.ref.note, content)
    } catch {
      // Tolerant catch, keeping the files.write/edit main channel undisturbed
    }
  }

  const isProtectedChatFile = (p: string): boolean => {
    const norm = p.replace(/\\/g, '/').toLowerCase()
    return norm === 'chat.json' || norm.endsWith('/chat.json')
  }

  const resolveSandboxedDocPath = (raw: string): { ok: true; path: string } | { ok: false; error: string } => {
    const trimmed = raw.trim()
    if (!trimmed) {
      const curDoc = resolveDoc('')
      if (curDoc.ok) {
        const disk = docPath?.(curDoc.ref.id)
        if (disk) {
          return { ok: true, path: resolveSandboxedPath(disk) }
        }
        const label = curDoc.ref.label.replace(/\\/g, '/')
        const title = curDoc.ref.title
        return { ok: true, path: resolveSandboxedPath(`docs/${label}/${title}.md`) }
      }
      return { ok: false, error: 'No file path given and no active teaching node; pass an explicit @files/... path' }
    }
    return { ok: true, path: resolveSandboxedPath(trimmed) }
  }

  const builtinReadOpts = (optArg: unknown) => {
    const opt = typeof optArg === 'string' ? { encoding: optArg } : asRecord(optArg)
    return {
      encoding: opt.encoding === 'base64' ? ('base64' as const) : opt.encoding === 'binary' ? ('binary' as const) : ('utf8' as const),
      offset: typeof opt.offset === 'number' ? opt.offset : undefined,
      maxBytes: typeof opt.maxBytes === 'number' ? opt.maxBytes : undefined,
    }
  }

  wrapApi(api, 'files.read', async (args) => {
    const rawP = asText(args[0])
    if (legacyNotePrefix(rawP)) return { ok: false, error: LEGACY_NOTE_HINT }
    if (isBuiltinRawPath(rawP)) return builtinRead(rawP, builtinReadOpts(args[1]))
    const resolved = resolveSandboxedDocPath(rawP)
    if (!resolved.ok) return { ok: false, error: resolved.error }
    const p = resolved.path
    const opt = builtinReadOpts(args[1])
    const nf = getNativeFiles()
    if (!nf) return { ok: true, content: '', encoding: 'utf8', size: 0 }
    return await nf.read(p, opt)
  }, log)

  /**
   * Right after writing .exam.xml / .lesson.xml / super-document HTML, have the host sync the
   * file summary back to the node immediately. This is not an interface-layer refill: when
   * the agent follows up with classroom.check / exam.read in the same round, the store must
   * already be updated. A sync failure does not roll back the file; it is only noted in the
   * receipt.
   */
  const attachFileSync = async (res: { ok?: boolean }, p: string) => {
    if (!res.ok || !fileSync) return res
    try {
      const sync = await fileSync(p)
      if (!sync) return res
      /*
       * The receipt must carry the authoritative path itself: a title in the content triggers an
       * automatic rename, and the path at write time no longer exists afterward. Here the synced
       * node url is handed out directly, so the agent need not node.get to guess again.
       */
      const where = sync.url
        ? `The node's current data.url is "${sync.url}"${sync.renamed ? ' (renamed from the title in the file; the old path is now invalid)' : ''}; use it for delivery and follow-up checks, not the write-time path.`
        : 'The node url is unchanged; you can keep using the path you wrote.'
      const said =
        sync.kind === 'exam'
          ? 'Exam paper synced: exam.read / node.get can now see question count and attempt cache.'
          : sync.kind === 'classroom'
            ? 'Classroom synced: classroom.check / node.get can now see scene count.'
            : 'Super document synced: viewerMeta.chars is the visible body character count (not HTML length), already written by the system — do not write it by hand.'
      const warning = sync.warnings?.length ? ' Note: ' + sync.warnings.join('; ') : ''
      const next = said + ' ' + where + warning
      return { ...res, ...(sync.url ? { url: sync.url } : {}), sync, next }
    } catch (err) {
      return {
        ...res,
        sync: { error: err instanceof Error ? err.message : String(err) },
        next: 'File written to disk, but node summary sync failed; read back with node.get before deciding whether to retry.',
      }
    }
  }

  wrapApi(api, 'files.write', async (args) => {
    const rawP = asText(args[0])
    if (legacyNotePrefix(rawP)) return { ok: false, error: LEGACY_NOTE_HINT }
    if (isBuiltinRawPath(rawP)) return { ok: false, error: BUILTIN_READONLY_ERROR }
    const resolved = resolveSandboxedDocPath(rawP)
    if (!resolved.ok) return { ok: false, error: resolved.error }
    const p = resolved.path
    if (isProtectedChatFile(p)) {
      return { ok: false, error: 'chat.json is core system session state; scripts cannot write or modify it directly' }
    }
    const rawContent = args[1]
    if (rawContent === undefined || rawContent === null) {
      return { ok: false, error: 'files.write content argument cannot be empty (undefined/null)' }
    }
    const content =
      typeof rawContent === 'string'
        ? rawContent
        : typeof rawContent === 'object'
          ? JSON.stringify(rawContent, null, 2)
          : String(rawContent)
    const opt = asRecord(args[2])
    const writeEncoding = opt.encoding === 'base64' ? 'base64' : 'utf8'
    const validation = validateWrittenContent(p, content, writeEncoding)
    const nf = getNativeFiles()
    if (!nf) {
      syncFileToStore(rawP, content)
      return {
        ok: true,
        path: p,
        bytesWritten: Buffer.byteLength(content, 'utf8'),
        ...(validation ? { validation } : {}),
      }
    }
    const res = await nf.write(p, content, {
      encoding: writeEncoding,
      overwrite: opt.overwrite !== false,
    })
    const syncGoalManifest = async (p: string, bytes: Uint8Array) => {
      try {
        const sync = await syncGoalFilesManifestForWrite(p, bytes)
        return sync ? { manifestEntry: sync.entry } : null
      } catch {
        return null
      }
    }
    const manifestBytes =
      opt.encoding === 'base64' ? fromBase64(content) : new TextEncoder().encode(content)
    if (res.ok) {
      const manifestSync = await syncGoalManifest(p, manifestBytes)
      syncFileToStore(rawP, content)
      vfsBus.notifyExternalChange({ path: p, action: 'write', content, source: 'agent' })
      const synced = await attachFileSync(res, p)
      const withManifest = manifestSync ? { ...(synced as Record<string, unknown>), ...manifestSync } : synced
      const withValidation = validation
        ? { ...(withManifest as Record<string, unknown>), validation }
        : withManifest
      /*
       * The title of .exam.xml / .lesson.xml is the source of the node name: after writing, the
       * canvas renames automatically by the file's <title> / course.title and syncs the node url.
       * If the receipt only gave the write-time path, follow-up delivery would use a stale path;
       * the synced url above is authoritative, and when sync is absent this warning gives the next step.
       */
      if ((synced as { sync?: unknown }).sync) return withValidation
      if (/\.(?:exam|lesson)\.xml$/i.test(p)) {
        return {
          ...(withValidation as Record<string, unknown>),
          warnings: [
            'This file may auto-rename from its content title: the path in this receipt is only the write-time path. Before continuing, read data.url back with api.node.get(node) and use that for delivery; do not keep using this path.',
          ],
        }
      }
      return withValidation
    }
    return res
  }, log)

  wrapApi(api, 'files.edit', async (args) => {
    const rawP = asText(args[0])
    if (legacyNotePrefix(rawP)) return { ok: false, error: LEGACY_NOTE_HINT }
    if (isBuiltinRawPath(rawP)) return { ok: false, error: BUILTIN_READONLY_ERROR }
    const resolved = resolveSandboxedDocPath(rawP)
    if (!resolved.ok) return { ok: false, error: resolved.error }
    const p = resolved.path
    if (isProtectedChatFile(p)) {
      return { ok: false, error: 'chat.json is core system session state; scripts cannot modify it directly' }
    }
    const opt = asRecord(args[1])
    const nf = getNativeFiles()
    if (!nf) return { ok: true, path: p, modified: false }
    if (typeof opt.replace === 'string') {
      return {
        ok: false,
        error:
          'files.edit replace must be an object { target, replacement } (old string in target, new string in replacement); do not put the old string directly in replace and the new one in content. For multiple edits use edits: [{ target, replacement }].',
      }
    }
    const replaceObj = opt.replace ? asRecord(opt.replace) : undefined
    const editsArr = Array.isArray(opt.edits) ? opt.edits.map(asRecord) : undefined
    const res = await nf.edit(p, {
      replace: replaceObj
        ? {
            target: asText(replaceObj.target ?? replaceObj.old ?? replaceObj.search ?? replaceObj.find),
            replacement: asText(replaceObj.replacement ?? replaceObj.new ?? replaceObj.replace),
            all: replaceObj.all === true,
          }
        : undefined,
      edits: editsArr
        ? editsArr.map((e) => ({
            ...e,
            target: e.target ?? e.old ?? e.search ?? e.find ? asText(e.target ?? e.old ?? e.search ?? e.find) : undefined,
            replacement: e.replacement ?? e.new ?? e.replace ? asText(e.replacement ?? e.new ?? e.replace) : undefined,
            append: typeof e.append === 'string' ? e.append : undefined,
            prepend: typeof e.prepend === 'string' ? e.prepend : undefined,
            insert: typeof e.insert === 'string' ? e.insert : undefined,
            after: typeof e.after === 'string' ? e.after : undefined,
            before: typeof e.before === 'string' ? e.before : undefined,
            all: e.all === true,
          }))
        : undefined,
      content: typeof opt.content === 'string' ? opt.content : undefined,
      append: typeof opt.append === 'string' ? opt.append : undefined,
      prepend: typeof opt.prepend === 'string' ? opt.prepend : undefined,
      start: typeof opt.start === 'number' ? opt.start : undefined,
      end: typeof opt.end === 'number' ? opt.end : undefined,
    })
    if (res.ok) {
      let latestContent: string | undefined
      let manifestSync: { manifestEntry: { hash: string; fileName: string; size: number; createdAt: number; createdAtISO?: string } } | null = null
      try {
        const latest = await nf.read(p, { encoding: 'utf8' })
        if (latest.ok && typeof latest.content === 'string') {
          latestContent = latest.content
          syncFileToStore(rawP, latest.content)
          const syncedManifest = await syncGoalFilesManifestForWrite(p, new TextEncoder().encode(latest.content))
          if (syncedManifest) manifestSync = { manifestEntry: syncedManifest.entry }
        }
      } catch {
        // ignore
      }
      vfsBus.notifyExternalChange({ path: p, action: 'edit', content: latestContent, source: 'agent' })
      const synced = await attachFileSync(res, p)
      const validation = latestContent !== undefined ? validateWrittenContent(p, latestContent) : undefined
      const withManifest = manifestSync ? { ...(synced as Record<string, unknown>), ...manifestSync } : synced
      return validation ? { ...(withManifest as Record<string, unknown>), validation } : withManifest
    }
    return res
  }, log)

  wrapApi(api, 'files.list', async (args) => {
    const rawP = args.length ? asText(args[0]) : '.'
    if (isBuiltinRawPath(rawP)) return builtinList(rawP)
    const p = resolveSandboxedPath(rawP)
    const nf = getNativeFiles()
    if (!nf) return { ok: true, path: p, entries: [], exists: true }
    const res = (await nf.list(p)) as { ok: boolean; path?: string; entries?: Array<string | { name?: string }>; exists?: boolean }
    if (res && res.ok && Array.isArray(res.entries)) {
      res.entries = res.entries.filter((e) => {
        const name = typeof e === 'string' ? e : e?.name
        return name !== 'chat.json'
      })
      if (typeof res.exists !== 'boolean') res.exists = true
    }
    return res
  }, log)

  wrapApi(api, 'files.stat', async (args) => {
    const rawP = asText(args[0])
    if (isBuiltinRawPath(rawP)) return builtinStat(rawP)
    const p = resolveSandboxedPath(rawP)
    const nf = getNativeFiles()
    if (!nf) return { ok: true, stat: { exists: true, isDirectory: false, isFile: true, size: 0, mtimeMs: 0, ctimeMs: 0 } }
    return await nf.stat(p)
  }, log)

  wrapApi(api, 'files.mkdir', async (args) => {
    const rawP = asText(args[0])
    if (isBuiltinRawPath(rawP)) return { ok: false, error: BUILTIN_READONLY_ERROR }
    const p = resolveSandboxedPath(rawP)
    const nf = getNativeFiles()
    if (!nf) return { ok: true }
    return await nf.mkdir(p)
  }, log)

  wrapApi(api, 'files.copy', async (args) => {
    const rawFrom = asText(args[0])
    const rawTo = asText(args[1])
    const opt = asRecord(args[2])
    if (isBuiltinRawPath(rawTo)) return { ok: false, error: BUILTIN_READONLY_ERROR }
    if (isBuiltinRawPath(rawFrom)) {
      const parsed = resolveBuiltinPath(rawFrom)
      if (!parsed.ok) return { ok: false, error: parsed.error }
      const read = builtinRead(rawFrom, { encoding: 'utf8' })
      if (!read.ok) return read
      const from = resolveSandboxedPath(rawTo)
      const nf = getNativeFiles()
      if (!nf) return { ok: true }
      return await nf.write(from, read.content, { encoding: 'utf8', overwrite: opt.overwrite !== false })
    }
    const from = resolveSandboxedPath(rawFrom)
    const to = resolveSandboxedPath(rawTo)
    const nf = getNativeFiles()
    if (!nf) return { ok: true }
    return await nf.copy(from, to, { overwrite: opt.overwrite !== false })
  }, log)

  wrapApi(api, 'files.move', async (args) => {
    const rawFrom = asText(args[0])
    const rawTo = asText(args[1])
    if (isBuiltinRawPath(rawFrom) || isBuiltinRawPath(rawTo)) {
      return { ok: false, error: BUILTIN_READONLY_ERROR }
    }
    const from = resolveSandboxedPath(rawFrom)
    const to = resolveSandboxedPath(rawTo)
    const nf = getNativeFiles()
    if (!nf) return { ok: true }
    return await nf.move(from, to)
  }, log)

  /**
   * Download a remote file to disk. workspace.download was retired with the workspace group
   * (user 2026-12-02 asked to remove that group); the persist capability moved into files:
   * fetch the bytes via fetch, then go through the same native write channel. The target
   * path resolves per files' criteria (absolute verbatim, relative under the current user
   * directory); when path is omitted, the last segment of the URL is taken.
   */
  wrapApi(api, 'files.download', async (args) => {
    const rawUrl = asText(args[0]).trim()
    if (!rawUrl) return { ok: false, error: 'files.download needs a url' }
    const fallback = rawUrl.split('/').pop()?.split('?')[0] || 'download.bin'
    const rawTarget = asText(args[1]).trim() || fallback
    if (isBuiltinRawPath(rawTarget)) return { ok: false, error: BUILTIN_READONLY_ERROR }
    const p = resolveSandboxedPath(rawTarget)
    if (isProtectedChatFile(p)) {
      return { ok: false, error: 'chat.json is core system session state; cannot be overwritten by download' }
    }
    const nf = getNativeFiles()
    if (!nf) return { ok: false, error: 'No native file channel available; download has nowhere to save' }
    try {
      /*
       * Bounded fetch: without a timeout a dead link can hang until execute's outer 15 s cut,
       * which looks like "execute timed out" and hides which URL was at fault. 12 s leaves room
       * for the structured receipt to come back.
       */
      const res = await fetch(rawUrl, { signal: AbortSignal.timeout(12_000) })
      if (!res.ok) {
        return {
          ok: false,
          code: 'DOWNLOAD_HTTP',
          status: res.status,
          url: rawUrl,
          error:
            'Download failed: HTTP ' +
            res.status +
            ' for ' +
            rawUrl +
            '. The link may need a browser session or no longer exist — do not retry the same guessed URL; use a URL returned by search, or cite the page as a web source instead.',
        }
      }
      const buf = new Uint8Array(await res.arrayBuffer())
      const write = await nf.write(p, toBase64(buf), { encoding: 'base64', overwrite: true })
      return { ...write, bytes: buf.length, url: rawUrl }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      const timedOut = e instanceof Error && (e.name === 'TimeoutError' || /timed? ?out|aborted/i.test(message))
      return {
        ok: false,
        code: timedOut ? 'DOWNLOAD_TIMEOUT' : 'DOWNLOAD_FAILED',
        url: rawUrl,
        ...(timedOut ? { timeoutMs: 12_000 } : {}),
        error:
          'Download failed: ' +
          message +
          (timedOut
            ? ' (no response within 12 s).'
            : ' (network / TLS / host refused the request).') +
          ' Do not retry the same URL blindly: verify it came from search results, or keep the source as a web citation.',
      }
    }
  }, log)

  /**
   * Multiple loose page images → one article-level PDF.
   *
   * The workflow should not create a node per image: first compose images belonging to one
   * article into a PDF in reading order, then hang one PDF file node in the topology. Images
   * accept PNG/JPEG bytes only; order is the argument order. Form:
   * api.files.imagesToPdf({ images: ['@files/p1.png', …], output:
   * '@files/article.pdf', title: '…' }).
   */
  wrapApi(api, 'files.imagesToPdf', async (args) => {
    const first = args[0]
    const spec = asRecord(first)
    const rawImages = Array.isArray(spec.images)
      ? spec.images
      : Array.isArray(first)
        ? first
        : typeof spec.images === 'string'
          ? spec.images.split(/\r?\n/)
          : typeof first === 'string'
            ? first.split(/\r?\n/)
            : []
    const images = rawImages.map(asText).map((p) => p.trim()).filter(Boolean)
    if (!images.length) {
      return { ok: false, error: 'files.imagesToPdf needs at least one image: images as a path array or newline-separated paths' }
    }
    if (images.length > 200) return { ok: false, error: 'At most 200 images per PDF; split by article' }
    const outputRaw = asText(spec.output ?? args[1]).trim()
    if (!outputRaw) return { ok: false, error: 'files.imagesToPdf needs output: path of the composed PDF' }
    if (!/\.pdf$/i.test(outputRaw)) return { ok: false, error: 'output must be a .pdf path' }
    if (isBuiltinRawPath(outputRaw)) return { ok: false, error: BUILTIN_READONLY_ERROR }
    if (images.some((raw) => isBuiltinRawPath(raw))) {
      return { ok: false, error: 'files.imagesToPdf cannot read images from the built-in virtual directory @unyra' }
    }
    const opts = asRecord(args[2])
    const title = asText(spec.title ?? opts.title).trim() || undefined
    const marginRaw = spec.margin ?? opts.margin
    const margin = typeof marginRaw === 'number' && Number.isFinite(marginRaw) ? marginRaw : undefined

    const nf = getNativeFiles()
    if (!nf) return { ok: false, error: 'No native file channel available; cannot read images or write PDF' }

    const pages: Array<{ name: string; bytes: Uint8Array }> = []
    for (let i = 0; i < images.length; i++) {
      const raw = images[i]
      const path = resolveSandboxedPath(raw)
      const read = await nf.read(path, { encoding: 'base64' })
      if (!read.ok) {
        return { ok: false, error: `Image ${i + 1} could not be read "${raw}": ${read.error}` }
      }
      if (typeof read.content !== 'string') {
        return { ok: false, error: `Image ${i + 1} could not be read "${raw}": result is not base64` }
      }
      const bytes = fromBase64(read.content)
      if (!bytes.length) return { ok: false, error: `Image ${i + 1} is an empty file: "${raw}"` }
      pages.push({ name: raw.split(/[\\/]/).pop() || raw, bytes })
    }

    let composed: Awaited<ReturnType<typeof composeImagePdf>>
    try {
      composed = await composeImagePdf(pages, { title, margin })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }

    const outputPath = resolveSandboxedPath(outputRaw)
    const write = await nf.write(outputPath, toBase64(composed.bytes), {
      encoding: 'base64',
      overwrite: true,
    })
    if (!write.ok) return write
    return {
      ...write,
      pageCount: composed.pageCount,
      images: images.length,
      bytes: composed.bytes.length,
    }
  }, log)

  wrapApi(api, 'files.delete', async (args) => {
    const rawP = asText(args[0])
    if (isBuiltinRawPath(rawP)) return { ok: false, error: BUILTIN_READONLY_ERROR }
    const p = resolveSandboxedPath(rawP)
    if (isProtectedChatFile(p)) {
      return { ok: false, error: 'chat.json is core system session state; scripts cannot delete it' }
    }
    const nf = getNativeFiles()
    if (!nf) return { ok: true }
    const res = await nf.delete(p)
    if (res.ok) {
      vfsBus.notifyExternalChange({ path: p, action: 'delete', source: 'agent' })
    }
    return res
  }, log)
}

/** Compatibility wrapper for existing callers/tests. */
export function installFiles(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installFilesModule(legacyApiModuleContext(api, opts, log))
}

