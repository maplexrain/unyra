/**
 * Agent API for the content-generation spec library.
 *
 * The role layer only exposes `fileSpec.list` (catalog); the work layer additionally has
 * `fileSpec.get` (full schema / writing guide) and `fileSpec.validate` (self-check after
 * generation).
 *
 * The validator reads real files, so SandboxOptions.paths() is needed here to resolve
 * @files / @workspace; the static specs themselves remain a registry and do not read or write
 * the store.
 */

import { getFileContentSpec, listFileContentSpecs } from '../../../learn/fileContent/specs'
import { validateFileContent } from '../../../learn/fileContent/validators'
import { resolveFileUrlRef } from '../../../learn/pathAliases'
import { userAbsPath } from '../../../lib/storage'
import { getNativeFiles } from './native'
import { wrapApi } from '../wrap'
import { asRecord, asText } from '../refs'
import type { SandboxCall, SandboxOptions } from '../types'

function pathOf(raw: string, opts: SandboxOptions): string | null {
  const ref = resolveFileUrlRef(raw, {
    goalId: opts.paths?.()?.goalId ?? null,
    nodeId: opts.paths?.()?.nodeId ?? null,
  })
  if (!ref) return null
  return ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
}

/** Files that are auto-renamed from the content title: validating against the old path will hit ENOENT, so an actionable next step must be given */
function isAutoRenameExt(p: string): boolean {
  return /\.(?:exam|lesson)\.xml$/i.test(p) || /\.html?$/i.test(p)
}

const MISSING_HINT =
  '如果这个文件刚写过，它可能已经按内容里的标题自动改名：改用 api.node.get 回读 data.url，或直接传 node 让校验器读节点当前路径。'

export function installFileSpec(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  wrapApi(api, 'fileSpec.list', () => ({
    ok: true,
    specs: listFileContentSpecs(),
    hint: '清单只给类型 / 扩展名 / 建议承接的 agent；写文件前用 api.fileSpec.get(id) 取完整 schema、工作流原文与写法，写完用 api.fileSpec.validate 自检（work 层可用）。',
  }), log)

  wrapApi(api, 'fileSpec.get', (args) => {
    const raw = args[0]
    const id = (typeof raw === 'string' ? raw : asText(asRecord(raw).id)).trim()
    if (!id.trim()) {
      return { ok: false, error: '缺少 id；先 api.fileSpec.list() 看可用类型' }
    }
    const spec = getFileContentSpec(id)
    if (!spec) {
      return {
        ok: false,
        error: `没有「${id}」的内容生成说明`,
        available: listFileContentSpecs().map((s) => s.id),
      }
    }
    return { ok: true, spec }
  }, log)

  wrapApi(api, 'fileSpec.validate', async (args) => {
    const o = asRecord(args[0])
    const id = asText(o.id ?? o.spec).trim().toLowerCase()
    if (!id) return { ok: false, error: '缺少 id；传 list 里的 superdoc / classroom / exam' }
    const spec = getFileContentSpec(id)
    if (!spec) {
      return { ok: false, error: `没有「${id}」的内容生成说明`, available: listFileContentSpecs().map((s) => s.id) }
    }

    const inline = typeof o.content === 'string' ? o.content : null
    /*
     * url takes priority, then node: the node is the source of truth for the path. The content
     * title auto-renames the file, so validating against the old path after writing will hit
     * ENOENT — passing a node lets this code read the node's current data.url itself.
     */
    const rawNode = asText(o.node ?? o.nodeId).trim()
    let rawUrl = asText(o.url ?? o.path).trim()
    let urlFromNode = false
    if (!rawUrl && rawNode) {
      const resolved = opts.resolveNode(rawNode)
      if (!resolved.ok) return { ok: false, error: resolved.message }
      const node = opts.nodes?.getNode(resolved.ref.id) as { data?: { url?: unknown } } | undefined
      const nodeUrl = String(node?.data?.url ?? '').trim()
      if (!nodeUrl) {
        return { ok: false, error: `节点「${rawNode}」没有绑定本地文件路径；改用 url 传一个具体文件` }
      }
      rawUrl = nodeUrl
      urlFromNode = true
    }
    if (!inline && !rawUrl) {
      return { ok: false, error: '缺少 content、url 或 node；生成完成后应传节点当前 url（或直接传 node），让校验器读真实文件' }
    }

    let content = inline
    if (content === null) {
      const abs = pathOf(rawUrl, opts)
      if (!abs) return { ok: false, error: `无法解析文件路径：${rawUrl}` }
      const nf = getNativeFiles()
      if (!nf) return { ok: false, error: '当前环境没有原生文件通道，无法读取待校验文件' }
      const read = await nf.read(abs, { encoding: 'utf8', maxBytes: 8 * 1024 * 1024 })
      if (!read?.ok) {
        return { ok: false, error: `${read?.error || '读取文件失败'}：${rawUrl}${isAutoRenameExt(abs) ? '。' + MISSING_HINT : ''}` }
      }
      content = asText(read.content)
    }

    const checked = validateFileContent(spec.id, content)
    return {
      ok: checked.ok,
      id: spec.id,
      valid: checked.ok,
      errors: checked.errors,
      warnings: checked.warnings,
      stats: checked.stats,
      summary: checked.summary,
      ...(rawUrl ? { url: rawUrl } : {}),
      ...(urlFromNode ? { urlFrom: 'node' as const } : {}),
    }
  }, log)
}
