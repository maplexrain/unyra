/**
 * 内容生成说明库的 agent API。
 *
 * role 层只放行 `fileSpec.list`（清单）；work 层才有 `fileSpec.get`（完整 schema / 写法）
 * 与 `fileSpec.validate`（生成完成后自检）。
 *
 * 校验器要读真实文件，所以这里需要 SandboxOptions 的 paths() 解析 @files / @workspace；
 * 静态说明本身仍是注册表，不读写 store。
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
    if (!id) return { ok: false, error: '缺少 id；传 list 里的 markdown / txt / tex / word / html / superdoc / classroom / exam' }
    const spec = getFileContentSpec(id)
    if (!spec) {
      return { ok: false, error: `没有「${id}」的内容生成说明`, available: listFileContentSpecs().map((s) => s.id) }
    }

    const inline = typeof o.content === 'string' ? o.content : null
    const rawUrl = asText(o.url ?? o.path).trim()
    if (!inline && !rawUrl) {
      return { ok: false, error: '缺少 content 或 url；生成完成后应传节点当前 url，让校验器读真实文件' }
    }

    const specId = spec.id
    // Word 是 ZIP 二进制，粘文本没有意义：读真实文件看大小。
    if (specId === 'word') {
      if (!rawUrl) {
        return { ok: false, error: 'Word 校验需要 url：请传节点当前 .docx 路径' }
      }
      const abs = pathOf(rawUrl, opts)
      if (!abs) return { ok: false, error: `无法解析文件路径：${rawUrl}` }
      const nf = getNativeFiles()
      if (!nf) return { ok: false, error: '当前环境没有原生文件通道，无法检查 DOCX' }
      const stat = await nf.stat(abs)
      if (!stat?.ok) return { ok: false, error: stat?.error || `文件不存在：${rawUrl}` }
      if (stat.exists === false) return { ok: false, error: `文件不存在：${rawUrl}` }
      const bytes = typeof stat.stat?.size === 'number' ? stat.stat.size : 0
      const ok = bytes > 0
      return {
        ok,
        id: specId,
        valid: ok,
        errors: ok ? [] : ['DOCX 文件大小为 0'],
        warnings: [],
        stats: { bytes },
        summary: ok ? `格式检查通过：DOCX ${bytes} 字节` : '格式检查失败：DOCX 文件为空',
      }
    }

    let content = inline
    if (content === null) {
      const abs = pathOf(rawUrl, opts)
      if (!abs) return { ok: false, error: `无法解析文件路径：${rawUrl}` }
      const nf = getNativeFiles()
      if (!nf) return { ok: false, error: '当前环境没有原生文件通道，无法读取待校验文件' }
      const read = await nf.read(abs, { encoding: 'utf8', maxBytes: 8 * 1024 * 1024 })
      if (!read?.ok) return { ok: false, error: read?.error || `读取文件失败：${rawUrl}` }
      content = asText(read.content)
    }

    const checked = validateFileContent(specId, content)
    return {
      ok: checked.ok,
      id: specId,
      valid: checked.ok,
      errors: checked.errors,
      warnings: checked.warnings,
      stats: checked.stats,
      summary: checked.summary,
      ...(rawUrl ? { url: rawUrl } : {}),
    }
  }, log)
}
