/**
 * doc（文档节点）——知识树里的讲义页，也是所有挂件的宿主。
 *
 * 与 V3 的差异：正文、描述、注解、便签、AIQA 会话全在 `data` 里；
 * 「自己的大纲 / 笔记 / 超级文档 / 试卷」都不再是字段，而是图上的子节点。
 */

import { latexDamageError } from '../../latexGuard'
import type { DocAnnotation, DocData, NodeKindSpec, NodeRecord, V4GraphSlice, ValidateResult } from '../types'
import { docCardHeight } from '../canvasMetrics'
import { bodyExcerpt } from '../canvasText'
import { normalizeTint } from '../../tint'
import { isRecord, list, text } from './shared'
import { sanitizeFollowUpThread } from '../../../../shared/understandFollowUp'

const STATUSES = ['learning', 'mastered'] as const

/** ```quote 引用块的格式校验（与 V3 validateDocReferences 的第二段同一口径） */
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
  const annotations: DocAnnotation[] = list<DocAnnotation>(src.annotations ?? prev?.annotations ?? [])
    .filter((a) => a && typeof a.term === 'string' && typeof a.body === 'string')
    .map((a) => {
      const thread = sanitizeFollowUpThread(a.thread)
      return {
        ...(typeof a.id === 'string' && a.id ? { id: a.id } : {}),
        term: a.term,
        body: a.body,
        ...(typeof a.occurrence === 'number' ? { occurrence: a.occurrence } : {}),
        ...(a.anchor ? { anchor: a.anchor } : {}),
        ...(typeof a.kind === 'string' && a.kind ? { kind: a.kind } : {}),
        ...(a.style ? { style: a.style } : {}),
        ...(typeof a.createdAt === 'number' ? { createdAt: a.createdAt } : {}),
        ...(thread ? { thread } : {}),
      }
    })
  const status = STATUSES.includes(text(src.status) as (typeof STATUSES)[number])
    ? (text(src.status) as DocData['status'])
    : (prev?.status ?? 'learning')
  return {
    teaching: typeof src.teaching === 'string' ? src.teaching : (prev?.teaching ?? ''),
    description: typeof src.description === 'string' ? src.description : (prev?.description ?? ''),
    status,
    annotations,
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
  maxParents: Infinity,
  allowedChildren: ['outline', 'note', 'superdoc', 'exam', 'video', 'project', 'file', 'web', 'classroom', 'doc'],

  createData(input) {
    return { ok: true, data: toData(input, null) }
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
      const bad = quoteWarnings(next.teaching)
      if (bad.length) diagnostics.push(`${bad.length} 处 quote 引用格式异常：${bad.join('；')}`)
      const refs = [...new Set([...next.teaching.matchAll(/moji:static\/([a-zA-Z0-9_-]+)/g)].map((m) => m[1]))]
      if (refs.length) {
        const known = ctx?.knownResourceIds
        if (known) {
          // 宿主给了资源库清单：缺席的那几条是**真问题**（图里指着一个不存在的资源）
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

  /** 「了解」注解 → 目标知识库（词条是派生物：注解改了，词条跟着改；注解删了，词条跟着撤） */
  onAfterUpdate(state: V4GraphSlice, prev: NodeRecord<'doc'>, next: NodeRecord<'doc'>): V4GraphSlice {
    const goalId = next.goalId
    const kept = (state.knowledge[goalId] ?? []).filter((k) => k.sourceNodeId !== next.id)
    const derived = next.data.annotations
      .filter((a) => a.kind === 'understand')
      .map((a) => ({
        id: `${next.id}:${a.term}`,
        term: a.term,
        summary: a.body,
        sourceNodeId: next.id,
        createdAt: prev.updatedAt,
      }))
    if (!derived.length && kept.length === (state.knowledge[goalId] ?? []).length) return state
    return { ...state, knowledge: { ...state.knowledge, [goalId]: [...kept, ...derived] } }
  },

  agentDoc: {
    summary: '文档节点——知识树的讲义页，也是挂件的宿主。node.get 的 data 读正文（teaching），node.update({ data }) 改正文。',
    createFields: 'title（必填）、data.teaching（正文初始内容）、data.description（150~300 字概念简述）',
    updateFields: 'title、data.teaching、data.description、data.status（learning|mastered）、data.annotations、data.notepads',
  },

  toAgentView(node, state) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      teaching: node.data.teaching,
      description: node.data.description,
      status: node.data.status,
      annotations: node.data.annotations,
      children: state.edges.filter((e) => e.from === node.id).map((e) => ({ uuid: e.to, slot: e.slot ?? null })),
    }
  },

  canvas: {
    width: 208,
    measureHeight(node) {
      return docCardHeight(!!node.data.teaching.trim())
    },
    present(node, ctx) {
      const body = node.data.teaching.trim()
      // 认领了上级目标项的文档：自己还是占位名（「新文档 / 新文档 2」）就显示接口名
      const claim = ctx.claimLabelOf?.(node.id) ?? ''
      const title = /^新文档( \d+)?$/.test(node.title) && claim ? claim : node.title
      const excerpt = body ? bodyExcerpt(body) : ''
      return {
        title,
        subtitle: body ? `${body.length} 字` : '还没有正文',
        ...(excerpt ? { excerpt } : {}),
        ...(body ? {} : { blank: true }),
      }
    },
  },
}



