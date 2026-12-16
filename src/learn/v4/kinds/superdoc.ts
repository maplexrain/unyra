/**
 * superdoc (super-doc node) — an interactive HTML.
 *
 * In V3 it was "a document field plus a `moji:super/{name}` link addressed by name"; from V4 on,
 * the name is just a title, and links find the node by uuid. The limit, non-empty, and other
 * validations are kept as-is.
 */

export const SUPERDOC_MAX_CHARS = 120_000
import type { NodeKindSpec, SuperdocData } from '../types'
import { CARD_W, CARD_H } from '../canvasMetrics'
import { isRecord, trimmed } from './shared'

function toData(raw: unknown, prev: SuperdocData | null): SuperdocData {
  const src = isRecord(raw) ? raw : {}
  return { html: typeof src.html === 'string' ? src.html : (prev?.html ?? '') }
}

export const superdocKind: NodeKindSpec<'superdoc'> = {
  kind: 'superdoc',
  label: '超级文档',

  createData(input) {
    const src = isRecord(input) ? input : {}
    const data = toData(input, null)
    // No committed html = blank shell; type / non-empty / limit are checked only when html is explicitly committed
    if (src.html === undefined) return { ok: true, data }
    if (typeof src.html !== 'string') return { ok: false, error: 'superdoc 的 html 必须是字符串' }
    if (!trimmed(data.html)) return { ok: false, error: '超级文档的 html 不能为空' }
    if (data.html.length > SUPERDOC_MAX_CHARS) {
      return { ok: false, error: `超级文档超过 ${SUPERDOC_MAX_CHARS} 字符上限（当前 ${data.html.length}）` }
    }
    return { ok: true, data }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'superdoc 的 data 必须是对象' }
    const next = toData(patch.data, prev.data)
    if (patch.data.html !== undefined) {
      if (typeof patch.data.html !== 'string') return { ok: false, error: 'superdoc 的 html 必须是字符串' }
      if (!trimmed(next.html)) return { ok: false, error: '超级文档的 html 不能为空' }
      if (next.html.length > SUPERDOC_MAX_CHARS) {
        return { ok: false, error: `超级文档超过 ${SUPERDOC_MAX_CHARS} 字符上限（当前 ${next.html.length}）` }
      }
    }
    return { ok: true, data: next }
  },

  agentDoc: {
    summary:
      '[兼容旧数据] 超级文档已改为 files/superdocs/*.html + file 节点的 viewer=superdoc；新内容不要建 superdoc 节点，node.create 会拒绝。',
    createFields: '仅旧数据读取；新内容用 api.files.write + node.create({ kind:"file", data:{ viewer:"superdoc" } })',
    updateFields: '仅旧数据读取；新内容直接改文件（files.write）',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      html: node.data.html,
      chars: node.data.html.length,
    }
  },

  canvas: {
    width: CARD_W,
    measureHeight() {
      return CARD_H
    },
    present(node, ctx) {
      const html = node.data.html.trim()
      const detached = ctx.isDetached?.(node.id) ?? false
      return {
        title: node.title,
        subtitle: detached
          ? html
            ? `${html.length} 字符 · 游离`
            : '游离 · 还是空的'
          : html
            ? `${html.length} 字符`
            : '还是空的',
        ...(html ? {} : { blank: true }),
      }
    },
  },
}


