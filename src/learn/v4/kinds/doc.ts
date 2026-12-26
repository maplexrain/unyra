/**
 * doc (document node) — the handout page in the knowledge tree, also the host of all
 * widgets.
 *
 * Difference from V3: body, description, annotations, notes, and AIQA sessions all live in
 * `data`; "own outline / notes / superdocs / exam papers" are no longer fields but child
 * nodes on the graph.
 */

import { latexDamageError } from '../../latexGuard'
import { normalizeEscapedFences, teachingWarnings } from '../../teachingLint'
import type { DocData, NodeKindSpec, ValidateResult } from '../types'
import { CARD_W, docCardHeight } from '../canvasMetrics'
import { bodyExcerpt } from '../canvasText'
import { normalizeTint } from '../../tint'
import { t } from '../../../i18n'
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
        bad.push(`${line.trim()} (empty file path)`)
        continue
      }
      const r = range.match(/^(\d+)(?:\s*(?:-|~)\s*(\d+))?$/)
      if (!r) {
        bad.push(`${line.trim()} (invalid line range "${range}")`)
        continue
      }
      const start = Number(r[1])
      const end = r[2] ? Number(r[2]) : start
      if (start < 1 || end < start) bad.push(`${line.trim()} (contradictory line range)`)
    }
  }
  return bad
}

/** Raw teaching string of a create/update payload, for the fence-repair diagnostic (toData already repaired the stored copy). */
function teachingOf(raw: unknown): string {
  const src = isRecord(raw) ? raw : {}
  return typeof src.teaching === 'string' ? src.teaching : ''
}

function repairedFenceNote(count: number): string {
  const escaped = '\\`\\`\\`'
  const fence = '```'
  return (
    'Repaired ' + count + ' hand-escaped fence marker(s) (' + escaped + ' -> ' + fence + ') before writing: '
    + 'a literal backslash before the backticks came from escaping inside String.raw, and with it no component fence parses. '
    + 'Nothing else changed; do not re-send the body.'
  )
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
    // Fences hand-escaped inside String.raw arrive as `\`\`\``; repairing here keeps every write path (create / update / edit) consistent.
    teaching: typeof src.teaching === 'string' ? normalizeEscapedFences(src.teaching).text : (prev?.teaching ?? ''),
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
  label: 'Doc',

  createData(input) {
    const data = toData(input, null)
    const diagnostics = teachingWarnings(data.teaching)
    const repaired = normalizeEscapedFences(teachingOf(input)).count
    if (repaired) diagnostics.unshift(repairedFenceNote(repaired))
    return { ok: true, data, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  validateUpdate(prev, patch, state, ctx): ValidateResult<'doc'> {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'doc data must be an object' }
    const next = toData(patch.data, prev.data)
    const teachingProvided = typeof patch.data.teaching === 'string'
    if (teachingProvided) {
      const damaged = latexDamageError(next.teaching)
      if (damaged) return { ok: false, error: damaged }
    }
    const diagnostics: string[] = []
    if (typeof patch.data.description === 'string' && next.description.length > 600) {
      diagnostics.push('description exceeds 600 chars; consider keeping it to 150-300 chars')
    }
    if (teachingProvided) {
      diagnostics.push(...teachingWarnings(next.teaching))
      const repaired = normalizeEscapedFences(teachingOf(patch.data)).count
      if (repaired) diagnostics.unshift(repairedFenceNote(repaired))
      const bad = quoteWarnings(next.teaching)
      if (bad.length) diagnostics.push(`${bad.length} malformed quote citation(s): ${bad.join('; ')}`)
      const refs = [...new Set([...next.teaching.matchAll(/moji:static\/([a-zA-Z0-9_-]+)/g)].map((m) => m[1]))]
      if (refs.length) {
        const known = ctx?.knownResourceIds
        if (known) {
          // The host gave the resource manifest: the absent entries are a **real problem** (the graph points at a resource that does not exist)
          const missing = refs.filter((id) => !known.has(id))
          if (missing.length) {
            diagnostics.push(`Body references ${missing.length} legacy static resource(s) not in the old library: ${missing.join(', ')} (legacy documents only; new images must be written to @files/ and referenced as ![alt](@files/<file>))`)
          }
        } else {
          diagnostics.push(`Body references ${refs.length} legacy static resource(s) (${refs.join(', ')}); new images must use @files/ references`)
        }
      }
    }
    void state
    return { ok: true, data: next, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary: 'Document node — a lecture page in the knowledge tree and a host for widgets. node.get body is in res.data.teaching (not res.node.data.teaching); use node.edit for partial edits and node.update({ data }) for full rewrites.',
    createFields: 'title (required), data.teaching (initial body), data.description (150-300 char concept summary)',
    updateFields: 'title, data.teaching, data.description, data.status (learning|mastered), data.notepads',
  },

  toAgentView(node, state) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      teaching: node.data.teaching,
      description: node.data.description,
      status: node.data.status,
      annotations: annotationsFromKnowledge(state.knowledge?.[node.goalId], node.data.annotationIds ?? []),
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
      const title = /^New document( \d+)?$/i.test(node.title) && claim ? claim : node.title
      const excerpt = body ? bodyExcerpt(body) : ''
      const learn = ctx.learnOf?.(node.id) ?? learnLinksInMarkdown(body)
      return {
        title,
        subtitle: body ? t('{0} characters', body.length) : t('No content yet'),
        ...(excerpt ? { excerpt } : {}),
        ...(learn.length ? { learn } : {}),
        ...(body ? {} : { blank: true }),
      }
    },
  },
}



