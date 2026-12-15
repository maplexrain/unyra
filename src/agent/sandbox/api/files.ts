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
 * node, temp variables via tmp…), but files.* no longer blocks you — blocking only forces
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
import { getNativeFiles } from './native'
import { composeImagePdf } from '../../../lib/pdf/imagePdf'
import type { SandboxCall, SandboxOptions } from '../types'

/** The v2-era "笔记/" / "notes/" shortcut paths were retired in Phase 2 (body goes only through api.node.*) */
const legacyNotePrefix = (raw: string): boolean => /^(?:笔记|notes)\//.test(raw.trim().replace(/\\/g, '/'))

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
  '「笔记/…」「notes/…」快捷路径已退役：笔记已迁移为文件节点，请用 api.node.search 找到对应 file 节点，或直接读写 @files/… 文件'

/** Real filesystem domain: files.read/write/edit/list/stat/mkdir/copy/move/delete (+ files.download in the workspace group) */
export function installFiles(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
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
    // Relative aliases: @files/… / @workspace/… / @goal/… / @workspaces/…
    if (p.startsWith('@')) {
      const paths = opts.paths?.()
      const rel = resolveAliasUserRel(p, { goalId: paths?.goalId ?? null, nodeId: paths?.nodeId ?? null })
      if (rel) {
        const abs = userAbsPath(rel)
        if (abs) return abs.replace(/\\/g, '/')
      }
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
        const resolved = opts.resolveDoc(nodeTarget)
        if (resolved.ok) opts.nodes?.writeDoc(resolved.ref.id, 'note', noteName, content)
        return
      }

      const cleanTarget = relDoc.replace(/\.md$/, '')
      const resolved = opts.resolveDoc(cleanTarget)
      if (!resolved.ok) return
      const nodeId = resolved.ref.id
      const kind = resolved.ref.kind === 'note' ? 'note' : 'teaching'
      opts.nodes?.writeDoc(nodeId, kind, resolved.ref.note, content)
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
      const curDoc = opts.resolveDoc('')
      if (curDoc.ok) {
        const disk = opts.docPath?.(curDoc.ref.id)
        if (disk) {
          return { ok: true, path: resolveSandboxedPath(disk) }
        }
        const label = curDoc.ref.label.replace(/\\/g, '/')
        const title = curDoc.ref.title
        return { ok: true, path: resolveSandboxedPath(`docs/${label}/${title}.md`) }
      }
      return { ok: false, error: '未指定文件路径且当前无激活的教学节点，请显式提供目标文件路径（例如 "docs/..." 或用 api.workspace.list() 查）' }
    }
    return { ok: true, path: resolveSandboxedPath(trimmed) }
  }

  wrapApi(api, 'files.read', async (args) => {
    const rawP = asText(args[0])
    if (legacyNotePrefix(rawP)) return { ok: false, error: LEGACY_NOTE_HINT }
    const resolved = resolveSandboxedDocPath(rawP)
    if (!resolved.ok) return { ok: false, error: resolved.error }
    const p = resolved.path
    const optArg = args[1]
    const opt = typeof optArg === 'string' ? { encoding: optArg } : asRecord(optArg)
    const nf = getNativeFiles()
    if (!nf) return { ok: true, content: '', encoding: 'utf8', size: 0 }
    return await nf.read(p, {
      encoding: opt.encoding === 'base64' ? 'base64' : opt.encoding === 'binary' ? 'binary' : 'utf8',
      offset: typeof opt.offset === 'number' ? opt.offset : undefined,
      maxBytes: typeof opt.maxBytes === 'number' ? opt.maxBytes : undefined,
    })
  }, log)

  /**
   * Right after writing .exam.xml / .lesson.xml / super-document HTML, have the host sync the
   * file summary back to the node immediately. This is not an interface-layer refill: when
   * the agent follows up with classroom.check / exam.read in the same round, the store must
   * already be updated. A sync failure does not roll back the file; it is only noted in the
   * receipt.
   */
  const attachFileSync = async (res: { ok?: boolean }, p: string) => {
    if (!res.ok || !opts.fileSync) return res
    try {
      const sync = await opts.fileSync(p)
      if (!sync) return res
      /*
       * The receipt must carry the authoritative path itself: a title in the content triggers an
       * automatic rename, and the path at write time no longer exists afterward. Here the synced
       * node url is handed out directly, so the agent need not node.get to guess again.
       */
      const where = sync.url
        ? `节点当前 data.url 就是「${sync.url}」${sync.renamed ? '（本次已按文件里的标题改名，旧路径已失效）' : ''}；执行 fileSpec.validate / 交付都用它，不要再用写入时的 path。`
        : '节点 url 没变，可以继续用你写入的 path。'
      const said =
        sync.kind === 'exam'
          ? '卷面已同步：exam.read / node.get 现在能看到题数和作答缓存。'
          : sync.kind === 'classroom'
            ? '课堂已同步：classroom.check / node.get 现在能看到幕数。'
            : '超级文档已同步：viewerMeta.chars 是可见正文字符数（不是 HTML 长度），已由系统写入，不要再手写。'
      const warning = sync.warnings?.length ? ' 注意：' + sync.warnings.join('；') : ''
      const next = said + where + warning
      return { ...res, ...(sync.url ? { url: sync.url } : {}), sync, next }
    } catch (err) {
      return {
        ...res,
        sync: { error: err instanceof Error ? err.message : String(err) },
        next: '文件已落盘，但节点摘要同步失败；先 node.get 回读，再决定是否重试。',
      }
    }
  }

  wrapApi(api, 'files.write', async (args) => {
    const rawP = asText(args[0])
    if (legacyNotePrefix(rawP)) return { ok: false, error: LEGACY_NOTE_HINT }
    const resolved = resolveSandboxedDocPath(rawP)
    if (!resolved.ok) return { ok: false, error: resolved.error }
    const p = resolved.path
    if (isProtectedChatFile(p)) {
      return { ok: false, error: 'chat.json 属于系统核心会话状态，禁止由脚本直接写入或修改' }
    }
    const rawContent = args[1]
    if (rawContent === undefined || rawContent === null) {
      return { ok: false, error: 'files.write 的 content 参数不能为空 (undefined/null)' }
    }
    const content =
      typeof rawContent === 'string'
        ? rawContent
        : typeof rawContent === 'object'
          ? JSON.stringify(rawContent, null, 2)
          : String(rawContent)
    const opt = asRecord(args[2])
    const nf = getNativeFiles()
    if (!nf) {
      syncFileToStore(rawP, content)
      return { ok: true, path: p, bytesWritten: Buffer.byteLength(content, 'utf8') }
    }
    const res = await nf.write(p, content, {
      encoding: opt.encoding === 'base64' ? 'base64' : 'utf8',
      overwrite: opt.overwrite !== false,
    })
    if (res.ok) {
      syncFileToStore(rawP, content)
      vfsBus.notifyExternalChange({ path: p, action: 'write', content, source: 'agent' })
      const synced = await attachFileSync(res, p)
      /*
       * The title of .exam.xml / .lesson.xml is the source of the node name: after writing, the
       * canvas renames automatically by the file's <title> / course.title and syncs the node url.
       * If the receipt only gave the write-time path, the agent running it through
       * fileSpec.validate gets ENOENT and misjudges the write as failed. The next step is fixed
       * here.
       */
      if ((synced as { sync?: unknown }).sync) return synced
      if (/\.(?:exam|lesson)\.xml$/i.test(p)) {
        return {
          ...synced,
          warnings: [
            '这个文件会按内容里的标题自动改名：本回执的 path 只是写入时的路径。继续操作先 api.node.get(node) 回读 data.url，或直接 api.fileSpec.validate({ id, node })；不要拿本 path 直接校验。',
          ],
        }
      }
      return synced
    }
    return res
  }, log)

  wrapApi(api, 'files.edit', async (args) => {
    const rawP = asText(args[0])
    if (legacyNotePrefix(rawP)) return { ok: false, error: LEGACY_NOTE_HINT }
    const resolved = resolveSandboxedDocPath(rawP)
    if (!resolved.ok) return { ok: false, error: resolved.error }
    const p = resolved.path
    if (isProtectedChatFile(p)) {
      return { ok: false, error: 'chat.json 属于系统核心会话状态，禁止由脚本直接修改' }
    }
    const opt = asRecord(args[1])
    const nf = getNativeFiles()
    if (!nf) return { ok: true, path: p, modified: false }
    if (typeof opt.replace === 'string') {
      return {
        ok: false,
        error:
          'files.edit 的 replace 必须是对象 { target, replacement }（旧串放 target，新串放 replacement），不能把旧串直接放 replace、新串放 content。多项修改用 edits: [{ target, replacement }]。',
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
      try {
        const latest = await nf.read(p, { encoding: 'utf8' })
        if (latest.ok && typeof latest.content === 'string') {
          latestContent = latest.content
          syncFileToStore(rawP, latest.content)
        }
      } catch {
        // ignore
      }
      vfsBus.notifyExternalChange({ path: p, action: 'edit', content: latestContent, source: 'agent' })
      return await attachFileSync(res, p)
    }
    return res
  }, log)

  wrapApi(api, 'files.list', async (args) => {
    const rawP = args.length ? asText(args[0]) : '.'
    const p = resolveSandboxedPath(rawP)
    const nf = getNativeFiles()
    if (!nf) return { ok: true, path: p, entries: [] }
    const res = (await nf.list(p)) as { ok: boolean; path?: string; entries?: Array<string | { name?: string }> }
    if (res && res.ok && Array.isArray(res.entries)) {
      res.entries = res.entries.filter((e) => {
        const name = typeof e === 'string' ? e : e?.name
        return name !== 'chat.json'
      })
    }
    return res
  }, log)

  wrapApi(api, 'files.stat', async (args) => {
    const rawP = asText(args[0])
    const p = resolveSandboxedPath(rawP)
    const nf = getNativeFiles()
    if (!nf) return { ok: true, stat: { exists: true, isDirectory: false, isFile: true, size: 0, mtimeMs: 0, ctimeMs: 0 } }
    return await nf.stat(p)
  }, log)

  wrapApi(api, 'files.mkdir', async (args) => {
    const rawP = asText(args[0])
    const p = resolveSandboxedPath(rawP)
    const nf = getNativeFiles()
    if (!nf) return { ok: true }
    return await nf.mkdir(p)
  }, log)

  wrapApi(api, 'files.copy', async (args) => {
    const from = resolveSandboxedPath(asText(args[0]))
    const to = resolveSandboxedPath(asText(args[1]))
    const opt = asRecord(args[2])
    const nf = getNativeFiles()
    if (!nf) return { ok: true }
    return await nf.copy(from, to, { overwrite: opt.overwrite !== false })
  }, log)

  wrapApi(api, 'files.move', async (args) => {
    const from = resolveSandboxedPath(asText(args[0]))
    const to = resolveSandboxedPath(asText(args[1]))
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
    if (!rawUrl) return { ok: false, error: 'files.download 需要一个 url' }
    const fallback = rawUrl.split('/').pop()?.split('?')[0] || 'download.bin'
    const p = resolveSandboxedPath(asText(args[1]).trim() || fallback)
    if (isProtectedChatFile(p)) {
      return { ok: false, error: 'chat.json 属于系统核心会话状态，不允许被下载覆盖' }
    }
    const nf = getNativeFiles()
    if (!nf) return { ok: false, error: '当前没有原生文件通道，下载无处落盘' }
    try {
      const res = await fetch(rawUrl)
      if (!res.ok) return { ok: false, error: '下载失败：HTTP ' + res.status }
      const buf = new Uint8Array(await res.arrayBuffer())
      const write = await nf.write(p, toBase64(buf), { encoding: 'base64', overwrite: true })
      return { ...write, bytes: buf.length, url: rawUrl }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }, log)

  /**
   * Multiple loose page images → one article-level PDF.
   *
   * The workflow should not create a node per image: first compose images belonging to one
   * article into a PDF in reading order, then hang one PDF file node in the topology. Images
   * accept PNG/JPEG bytes only; order is the argument order. Form:
   * api.files.imagesToPdf({ images: ['@workspace/p1.png', …], output:
   * '@workspace/article.pdf', title: '…' }).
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
      return { ok: false, error: 'files.imagesToPdf 至少需要一张图片：images 传路径数组或换行分隔的路径' }
    }
    if (images.length > 200) return { ok: false, error: '一次最多合成 200 张图片，请按文章拆分' }
    const outputRaw = asText(spec.output ?? args[1]).trim()
    if (!outputRaw) return { ok: false, error: 'files.imagesToPdf 需要 output：合成后的 PDF 路径' }
    if (!/\.pdf$/i.test(outputRaw)) return { ok: false, error: 'output 必须是 .pdf 路径' }
    const opts = asRecord(args[2])
    const title = asText(spec.title ?? opts.title).trim() || undefined
    const marginRaw = spec.margin ?? opts.margin
    const margin = typeof marginRaw === 'number' && Number.isFinite(marginRaw) ? marginRaw : undefined

    const nf = getNativeFiles()
    if (!nf) return { ok: false, error: '当前没有原生文件通道，无法读取图片或落盘 PDF' }

    const pages: Array<{ name: string; bytes: Uint8Array }> = []
    for (let i = 0; i < images.length; i++) {
      const raw = images[i]
      const path = resolveSandboxedPath(raw)
      const read = await nf.read(path, { encoding: 'base64' })
      if (!read.ok) {
        return { ok: false, error: `第 ${i + 1} 张图片读不到「${raw}」：${read.error}` }
      }
      if (typeof read.content !== 'string') {
        return { ok: false, error: `第 ${i + 1} 张图片读不到「${raw}」：读取结果不是 base64` }
      }
      const bytes = fromBase64(read.content)
      if (!bytes.length) return { ok: false, error: `第 ${i + 1} 张图片是空文件：「${raw}」` }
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
    const p = resolveSandboxedPath(rawP)
    if (isProtectedChatFile(p)) {
      return { ok: false, error: 'chat.json 属于系统核心会话状态，禁止由脚本删除' }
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
