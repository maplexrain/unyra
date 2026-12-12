/**
 * note（笔记节点）——学习者自己写的一页，可游离开、可挂到文档 / 试卷 / 视频 / 课堂下。
 *
 * 只允许一个上游（`maxParents: 1`）：换宿主 = 改边的 from，内容与 md 原样。
 * 名字不再是身份：`title` 就是名字，改名不动 md（V3 里页签按 name 认的那套耦合随之消失）。
 */

import type { NodeKindSpec, NoteData } from '../types'
import { NOTE_CARD_W, noteCardHeight } from '../canvasMetrics'
import { isRecord } from './shared'

const FORMATS = ['markdown', 'text', 'html', 'typst']

function toData(raw: unknown, prev: NoteData | null): NoteData {
  const src = isRecord(raw) ? raw : {}
  const format = typeof src.format === 'string' && FORMATS.includes(src.format) ? src.format : prev?.format
  const summary = typeof src.summary === 'string' ? src.summary : prev?.summary
  return {
    content: typeof src.content === 'string' ? src.content : (prev?.content ?? ''),
    ...(format ? { format } : {}),
    ...(typeof summary === 'string' && summary.trim() ? { summary: summary.trim().slice(0, 200) } : {}),
  }
}

export const noteKind: NodeKindSpec<'note'> = {
  kind: 'note',
  label: '笔记',
  maxParents: 1,
  allowedChildren: ['file', 'web'],

  createData(input) {
    const data = toData(input, null)
    return { ok: true, data }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'note 的 data 必须是对象' }
    if (patch.data.format !== undefined && !FORMATS.includes(String(patch.data.format))) {
      return { ok: false, error: `note 的 format 只能是 ${FORMATS.join(' / ')}` }
    }
    if (patch.data.content !== undefined && typeof patch.data.content !== 'string') {
      return { ok: false, error: 'note 的 content 必须是字符串' }
    }
    const next = toData(patch.data, prev.data)
    const diagnostics: string[] = []
    if (next.content.length > 400_000) diagnostics.push('笔记超过 40 万字符，建议拆分')
    return { ok: true, data: next, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary: '笔记节点——学习者自己的那一页；一个节点只能有一个上级，换宿主是改边不是改内容。',
    createFields: 'title（笔记名）、data.content、data.format（markdown|text|html|typst，默认 markdown）',
    updateFields: 'title（改名不动 md）、data.content、data.format、data.summary（≤200 字）',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      name: node.title,
      content: node.data.content,
      format: node.data.format ?? 'markdown',
      summary: node.data.summary ?? null,
    }
  },

  canvas: {
    width: NOTE_CARD_W,
    measureHeight(node) {
      return noteCardHeight(!!node.data.summary, node.data.summary?.length ?? 0)
    },
    present(node, ctx) {
      const content = node.data.content.trim()
      const detached = ctx.isDetached?.(node.id) ?? false
      return {
        title: node.title,
        subtitle: detached
          ? content
            ? `${content.length} 字 · 游离`
            : '游离 · 还是空的'
          : content
            ? `${content.length} 字`
            : '还是空的',
        ...(node.data.summary ? { summary: node.data.summary } : {}),
      }
    },
  },
}

