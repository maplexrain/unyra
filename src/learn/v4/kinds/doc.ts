/**
 * doc (document node) — the handout page in the knowledge tree, also the host of all
 * widgets.
 *
 * Difference from V3: body, description, annotations, notes, and AIQA sessions all live in
 * `data`; "own outline / notes / superdocs / exam papers" are no longer fields but child
 * nodes on the graph.
 */

import { latexDamageError } from '../../latexGuard'
import { teachingWarnings } from '../../teachingLint'
import type { DocData, NodeKindSpec, ValidateResult } from '../types'
import { CARD_W, docCardHeight } from '../canvasMetrics'
import { bodyExcerpt } from '../canvasText'
import { normalizeTint } from '../../tint'
import { learnLinksInMarkdown } from '../../../lib/nodeLink'
import { isRecord, text } from './shared'
import { annotationsFromKnowledge } from '../../knowledgeAnnotations'

const STATUSES = ['learning', 'mastered'] as const

/** Format check for ```quote quote blocks (same rule as the second segment of V3 validateDocReferences) */
function quoteWarnings(teaching: string): string[] {
  const bad: string[] = []
  for (const block of teaching.matchAll(/```quote\s*([\s\S]*?)```/g)) {
    for (const line of block[1].split(/\r?\n/)) {
      const m = line.match(/^\s*@([^\r\n(]+)\(([^)]+)\)/)
      if (!m) continue
      const file = m[1].trim()
      const range = m[2].trim()
      if (!file) {
        bad.push(`${line.trim()}（文件路径为空）`)
        continue
      }
      const r = range.match(/^(\d+)(?:\s*(?:-|~|至|到)\s*(\d+))?$/)
      if (!r) {
        bad.push(`${line.trim()}（行号格式不合法「${range}」）`)
        continue
      }
      const start = Number(r[1])
      const end = r[2] ? Number(r[2]) : start
      if (start < 1 || end < start) bad.push(`${line.trim()}（行号区间矛盾）`)
    }
  }
  return bad
}

function toData(raw: unknown, prev: DocData | null): DocData {
  const src = isRecord(raw) ? raw : {}
  const rawIds = Array.isArray(src.annotationIds) ? src.annotationIds : prev?.annotationIds
  const annotationIds = Array.isArray(rawIds)
    ? rawIds.filter((id): id is string => typeof id === 'string' && !!id)
    : []
  const status = STATUSES.includes(text(src.status) as (typeof STATUSES)[number])
    ? (text(src.status) as DocData['status'])
    : (prev?.status ?? 'learning')
  return {
    teaching: typeof src.teaching === 'string' ? src.teaching : (prev?.teaching ?? ''),
    description: typeof src.description === 'string' ? src.description : (prev?.description ?? ''),
    status,
    ...(annotationIds.length ? { annotationIds } : {}),
    ...(Array.isArray(src.notepads ?? prev?.notepads) ? { notepads: (src.notepads ?? prev?.notepads) as unknown[] } : {}),
    ...(isRecord(src.aiqaChats ?? prev?.aiqaChats) ? { aiqaChats: (src.aiqaChats ?? prev?.aiqaChats) as Record<string, unknown> } : {}),
    ...(normalizeTint(src.tint ?? prev?.tint) ? { tint: normalizeTint(src.tint ?? prev?.tint) as string } : {}),
    origin: ((src.origin ?? prev?.origin) === 'user' ? 'user' : 'ai') as DocData['origin'],
    ...(typeof (src.lastStudiedAt ?? prev?.lastStudiedAt) === 'number'
      ? { lastStudiedAt: (src.lastStudiedAt ?? prev?.lastStudiedAt) as number }
      : {}),
  }
}

export const docKind: NodeKindSpec<'doc'> = {
  kind: 'doc',
  label: '文档',

  createData(input) {
    const data = toData(input, null)
    const diagnostics = teachingWarnings(data.teaching)
    return { ok: true, data, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  validateUpdate(prev, patch, state, ctx): ValidateResult<'doc'> {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'doc 的 data 必须是对象' }
    const next = toData(patch.data, prev.data)
    const teachingProvided = typeof patch.data.teaching === 'string'
    if (teachingProvided) {
      const damaged = latexDamageError(next.teaching)
      if (damaged) return { ok: false, error: damaged }
    }
    const diagnostics: string[] = []
    if (typeof patch.data.description === 'string' && next.description.length > 600) {
      diagnostics.push('description 超过 600 字，建议收敛到 150~300 字')
    }
    if (teachingProvided) {
      diagnostics.push(...teachingWarnings(next.teaching))
      const bad = quoteWarnings(next.teaching)
      if (bad.length) diagnostics.push(`${bad.length} 处 quote 引用格式异常：${bad.join('；')}`)
      const refs = [...new Set([...next.teaching.matchAll(/moji:static\/([a-zA-Z0-9_-]+)/g)].map((m) => m[1]))]
      if (refs.length) {
        const known = ctx?.knownResourceIds
        if (known) {
          // The host gave the resource manifest: the absent entries are a **real problem** (the graph points at a resource that does not exist)
          const missing = refs.filter((id) => !known.has(id))
          if (missing.length) {
            diagnostics.push(`正文引用了 ${missing.length} 个资源库里不存在的资源：${missing.join(', ')}（api.res 里查清单，或换成现有 uuid）`)
          }
        } else {
          diagnostics.push(`正文引用 ${refs.length} 个静态资源（${refs.join(', ')}）；本轮宿主未提供资源库清单，只做了格式校验`)
        }
      }
    }
    void state
    return { ok: true, data: next, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary: '文档节点——知识树的讲义页，也是挂件的宿主。node.get 的正文在 res.data.teaching（不是 res.node.data.teaching），局部改正文用 node.edit，整篇写用 node.update({ data })。',
    createFields: 'title（必填）、data.teaching（正文初始内容）、data.description（150~300 字概念简述）',
    updateFields: 'title、data.teaching、data.description、data.status（learning|mastered）、data.notepads',
  },

  toAgentView(node, state) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      teaching: node.data.teaching,
      description: node.data.description,
      status: node.data.status,
      annotations: annotationsFromKnowledge(state.knowledge[node.goalId], node.data.annotationIds ?? []),
      children: state.edges.filter((e) => e.from === node.id).map((e) => ({ uuid: e.to })),
    }
  },

  canvas: {
    width: CARD_W,
    measureHeight(node, ctx) {
      const body = node.data.teaching.trim()
      const learn = ctx.learnOf?.(node.id) ?? learnLinksInMarkdown(body)
      return docCardHeight(!!body, learn.length)
    },
    present(node, ctx) {
      const body = node.data.teaching.trim()
      // A document that claimed a parent goal item: still showing its placeholder name ("New document / New document 2") falls back to the interface name
      const claim = ctx.claimLabelOf?.(node.id) ?? ''
      const title = /^新文档( \d+)?$/.test(node.title) && claim ? claim : node.title
      const excerpt = body ? bodyExcerpt(body) : ''
      const learn = ctx.learnOf?.(node.id) ?? learnLinksInMarkdown(body)
      return {
        title,
        subtitle: body ? `${body.length} 字` : '还没有正文',
        ...(excerpt ? { excerpt } : {}),
        ...(learn.length ? { learn } : {}),
        ...(body ? {} : { blank: true }),
      }
    },
  },
}



