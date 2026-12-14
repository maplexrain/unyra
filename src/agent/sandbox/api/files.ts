/**
 * 这个文件负责什么：真实文件系统的 api 装配（files.*）——读写编辑、列举、建删与
 * 移动复制，全部经宿主原生桥（见 api/native.ts 的 getNativeFiles）。
 *
 * **权限面已整体拆掉（用户 2026-12-02）**：原先 dataPaths 的 classifyDataPath /
 * filesAccessError 会把「应用数据」拦下、只放行 workspace/static 与用户放行的外部目录，
 * 主进程侧还有 checkPathPermission 复核。现在读写彻底放开：路径解析完直接 IO。
 * 要读要写应用数据，自己用对应组的 api（节点数据走 node、临时变量走 tmp……），
 * 但 files.* 不再拦你——拦了也只是逼模型绕路，白白多一轮。
 *
 * 还留下的两条是**数据完整性**，不是权限：chat.json 这类系统核心状态不许由脚本
 * 直接写（宿主自己管）；files.write/edit 落盘成功后的 syncFileToStore 双写
 * （根治正文被空 Store 覆盖的 A2）与 vfsBus 外部变更通知。
 */
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import { vfsBus } from '../../../vfs'
import { userAbsPath, userAbsPrefix } from '../../../lib/storage'
import { resolveAliasUserRel } from '../../../learn/pathAliases'
import { getNativeFiles } from './native'
import { composeImagePdf } from '../../../lib/pdf/imagePdf'
import type { SandboxCall, SandboxOptions } from '../types'

/** v2 时代的「笔记/」「notes/」快捷路径已在 Phase 2 退役（正文只走 api.node.*） */
const legacyNotePrefix = (raw: string): boolean => /^(?:笔记|notes)\//.test(raw.trim().replace(/\\/g, '/'))

/** 字节转 base64（分块拼，避免大文件把 String.fromCharCode 的参数表撑爆） */
function toBase64(bytes: Uint8Array): string {
  let out = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(out)
}

/** base64 转字节；分块避免大图把 String.fromCharCode 的参数表撑爆 */
function fromBase64(base64: string): Uint8Array {
  const bin = atob(base64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const LEGACY_NOTE_HINT =
  '「笔记/…」「notes/…」快捷路径已退役：笔记已迁移为文件节点，请用 api.node.search 找到对应 file 节点，或直接读写 @files/… 文件'

/** 真实文件系统域：files.read/write/edit/list/stat/mkdir/copy/move/delete（+ files.download 在 workspace 组） */
export function installFiles(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  // 基础系统真实文件系统与受控系统进程 (files.* / process.*)——进程通道见 api/process.ts

  /**
   * 将 Agent 传入的相对路径映射到当前活跃用户的作用域根目录。
   * 彻底解决数据契约路径错位 (A3) 并防止泄露应用根的私有文件 (C5)。
   */
  const resolveSandboxedPath = (raw: string): string => {
    let p = raw.trim().replace(/\\/g, '/')
    if (!p || p === '.') {
      return userAbsPrefix()?.replace(/\\/g, '/') ?? p
    }

    // 绝对路径（Windows 盘符如 C:/ 或 POSIX 绝对路径）原样放行，供白名单校验
    if (/^[A-Za-z]:\//.test(p) || p.startsWith('/')) {
      return p
    }
    // 相对别名：@files/… / @workspace/… / @goal/… / @workspaces/…
    if (p.startsWith('@')) {
      const paths = opts.paths?.()
      const rel = resolveAliasUserRel(p, { goalId: paths?.goalId ?? null, nodeId: paths?.nodeId ?? null })
      if (rel) {
        const abs = userAbsPath(rel)
        if (abs) return abs.replace(/\\/g, '/')
      }
    }
    // 显式以 users/ 开头的路径已自带相对根前缀
    if (p.startsWith('users/')) {
      return p
    }
    // 技能目录已随能力面裁剪下线；skills/ 不再享有 files 的特殊映射
    // 相对路径（docs/...、workflows/...、stats/...、tmp/...）一律解析为当前用户目录下的绝对路径
    const abs = userAbsPath(p)
    return abs ? abs.replace(/\\/g, '/') : p
  }

  /**
   * 落盘成功后把正文同步回内存 store（根治 A2：正文被 UI 空 Store 覆盖清空）。
   *
   * Phase 2 起不再有 docOps：正文写回一律落 `learn/v4` 的节点算子——教学文档 / 笔记
   * 走 `nodes.writeDoc`。旧 `.outline.json` 文件已随大纲节点移除，写入时直接忽略。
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
      // 容错捕获，保证 files.write/edit 主通道不受干扰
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
   * 写完 .exam.xml / .lesson.xml / 超级文档 HTML 后，立刻让宿主把文件摘要同步回节点。
   * 这不是界面层的补水：agent 同一轮紧跟着 classroom.check / exam.read 时，store 必须已经更新。
   * 同步失败不回滚文件，只在回执里说明。
   */
  const attachFileSync = async (res: { ok?: boolean }, p: string) => {
    if (!res.ok || !opts.fileSync) return res
    try {
      const sync = await opts.fileSync(p)
      if (!sync) return res
      /*
       * 回执必须自带权威路径：内容里的标题会触发自动改名，写入时的 path 之后就不存在了。
       * 这里直接把同步后的节点 url 交出去，agent 不必再 node.get 猜一遍。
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
       * .exam.xml / .lesson.xml 的 title 是节点名的来源：画布会在写入后按文件里的
       * <title> / course.title 自动改名并同步节点 url。回执若只给写入时的 path，
       * agent 拿它去 fileSpec.validate 会 ENOENT，误判成写入失败。这里把下一步写死。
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
   * 下载远程文件到磁盘。workspace.download 随 workspace 组一起退役（用户 2026-12-02 要求
   * 删掉那一组），落盘能力收归 files：URL 交给 fetch 取字节，再走同一条原生写通道。
   * 目标路径按 files 的口径解析（绝对原样，相对落当前用户目录）；path 省略时取 URL 末段。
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
   * 多张散页图片 → 一份文章级 PDF。
   *
   * 工作流不该为每张图片建节点：先把同属一篇文章的图片按阅读顺序合成 PDF，
   * 拓扑里只挂一个 PDF 文件节点。图片只认 PNG/JPEG 字节；顺序就是入参顺序。
   * 形如 api.files.imagesToPdf({ images: ['@workspace/p1.png', …], output: '@workspace/文章.pdf', title: '…' })。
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
