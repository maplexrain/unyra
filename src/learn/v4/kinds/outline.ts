/**
 * outline（大纲节点）——只描述直接下一层的计划，一层为止。
 *
 * V3 里大纲「附身」在文档上（`o:{docId}` 派生的 uuid + 以宿主文档 md 发声的边），
 * V4 起它是一等节点：`doc → outline` 一条边，槽位由 `getSlots()` 声明，
 * 下游认领哪个目标项记在边的 `slot` 上。
 */

import type { NodeKindSpec, OutlineData, OutlineItem, SlotDecl } from '../types'
import { OUTLINE_CARD_W, outlineCardHeight } from '../canvasMetrics'
import { clip } from '../canvasText'
import { isRecord, list, trimmed } from './shared'

const MAX_ITEMS = 30

function toItems(raw: unknown): OutlineItem[] {
  const out: OutlineItem[] = []
  const seen = new Set<string>()
  for (const item of list<Record<string, unknown>>(raw)) {
    if (!isRecord(item)) continue
    const title = trimmed(item.title)
    if (!title) continue
    const key = trimmed(item.key) || title.toLowerCase().replace(/[\s\u3000]+/g, '')
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push({ key, title, summary: trimmed(item.summary) })
    if (out.length >= MAX_ITEMS) break
  }
  return out
}

function toData(raw: unknown, prev: OutlineData | null): OutlineData {
  const src = isRecord(raw) ? raw : {}
  const guide = typeof src.guide === 'string' ? src.guide : prev?.guide
  return {
    intro: typeof src.intro === 'string' ? src.intro : (prev?.intro ?? ''),
    children: toItems(src.children ?? prev?.children ?? []),
    ...(typeof guide === 'string' && guide.trim() ? { guide } : {}),
  }
}

export const outlineKind: NodeKindSpec<'outline'> = {
  kind: 'outline',
  label: '大纲',
  maxParents: Infinity,
  allowedChildren: ['doc', 'outline', 'note', 'superdoc', 'exam', 'video', 'project', 'file', 'web', 'classroom'],

  getSlots(node): SlotDecl[] {
    return node.data.children.map((c) => ({ key: c.key, label: c.title }))
  },

  createData(input) {
    return { ok: true, data: toData(input, null) }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'outline 的 data 必须是对象' }
    const next = toData(patch.data, prev.data)
    const diagnostics: string[] = []
    if (Array.isArray(patch.data.children) && list(patch.data.children).length > MAX_ITEMS) {
      diagnostics.push(`目标项超过 ${MAX_ITEMS} 条，只保留前 ${MAX_ITEMS} 条`)
    }
    return { ok: true, data: next, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary: '大纲节点——只规划直接下层：导语 + 子目标清单（一层为止，孙辈由子目标自己的大纲负责）。',
    createFields: 'title、data.intro、data.children[]（{ title, summary }，key 自动从标题生成）',
    updateFields: 'title、data.intro、data.children、data.guide（导读）',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      intro: node.data.intro,
      slots: node.data.children.map((c) => ({ key: c.key, label: c.title, summary: c.summary })),
      guide: node.data.guide ?? null,
    }
  },

  canvas: {
    width: OUTLINE_CARD_W,
    measureHeight(node) {
      return outlineCardHeight(node.data.children.length)
    },
    present(node, ctx) {
      const intro = node.data.intro?.trim() ?? ''
      const slots = node.data.children.map((c, index) => ({ key: c.key, label: c.title, index }))
      return {
        title: node.title || '大纲',
        subtitle: slots.length
          ? `${slots.length} 个目标项`
          : intro
            ? clip(intro)
            : ctx.isDetached?.(node.id)
              ? '还没有目标项'
              : '还没有大纲',
        ...(node.data.guide ? { hasGuide: true } : {}),
        blank: slots.length === 0 && !intro,
        slots,
      }
    },
  },
}

