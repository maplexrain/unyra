/**
 * V3 snapshot → V4 graph slice (pure function, no disk access).
 *
 * Three kinds of 'folding' happen here:
 * 1. **Nesting → edges**: `notes[]` / `superdocs[]` / `exam.nodeId` / possessing `outline` all
 *    become standard edges;
 * 2. **`o:` prefix → plain UUID**: `o:{x}` gets a fresh id recorded in `legacyIdMap` (the old
 *    mapping is kept so reruns can reuse it);
 * 3. **Outline voice → explicit edges**: V3 possessed outlines speak via the host document id
 *    (`from = docId`); V4 splits this into `doc → outline` + `outline → child node (slot)`, so
 *    the canvas no longer guesses through a 'hub translation'.
 */

import type { Exam } from '../../learn/exam/types'
import type { DocData, NodeEdge, NodeKind, NodeRecord, V4GraphSlice } from '../../learn/v4/types'
import { emptySlice } from '../../learn/v4/empty'
import { examDataFrom } from '../../learn/v4/kinds/exam'
import { inferPathKind } from '../../learn/v4/kinds/directory'
import { isRecord, list, text, trimmed } from '../../learn/v4/kinds/shared'
import type { V3Doc, V3NodeFile, V3Snapshot } from './v3Source'

export interface AssetMove {
  from: string
  to: string
}

export interface ConvertResult {
  slice: V4GraphSlice
  moves: AssetMove[]
}

interface RawEdge {
  from: string
  to: string
  slot?: string
  createdAt: number
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const recs = (v: unknown): Array<Record<string, unknown>> => list<Record<string, unknown>>(v)

function docData(doc: V3Doc): DocData {
  const f: V3NodeFile = doc.file
  const legacyAnnotations = list(f.annotations)
  const data = {
    teaching: doc.content.teaching,
    description: text(f.description),
    status: f.status === 'mastered' ? 'mastered' : 'learning',
    origin: f.origin === 'user' ? 'user' : 'ai',
    // Carry over as-is: on first load after persistence, the old annotation migration in normalize writes it into the target knowledge base
    ...(legacyAnnotations.length ? { annotations: legacyAnnotations } : {}),
  } as unknown as DocData
  if (Array.isArray(f.notepads)) data.notepads = f.notepads
  if (isRecord(f.aiqaChats)) data.aiqaChats = f.aiqaChats
  if (typeof f.tint === 'string') data.tint = f.tint
  if (typeof f.lastStudiedAt === 'number') data.lastStudiedAt = f.lastStudiedAt
  return data
}

function outlineItems(rawChildren: unknown): Array<{ key: string; title: string; summary: string }> {
  return recs(rawChildren).flatMap((c) => {
    const title = trimmed(c.title)
    if (!title) return []
    return [{ key: trimmed(c.key) || title.toLowerCase().replace(/[\s\u3000]+/g, ''), title, summary: trimmed(c.summary) }]
  })
}

/** Old id → new id: only ids with a `:` prefix are replaced (the rest stay as-is, preserving tabs / coordinates / links) */
function mapper(legacy: Record<string, string>): (old: string) => string {
  return (old) => {
    if (!old) return old
    const hit = legacy[old]
    if (hit) return hit
    const next = old.includes(':') ? crypto.randomUUID() : old
    legacy[old] = next
    return next
  }
}

export function convertV3(snapshot: V3Snapshot): ConvertResult {
  const slice = emptySlice()
  const nodes: Record<string, NodeRecord> = {}
  const rawEdges: RawEdge[] = []
  const positions: Record<string, { x: number; y: number }> = {}
  const moves: AssetMove[] = []
  const legacyAll: Record<string, Record<string, string>> = {}
  const attached = new Map<string, string>()
  const createdAt = new Map<string, number>()

  for (const goal of snapshot.goals) {
    const legacy: Record<string, string> = {}
    legacyAll[goal.id] = legacy
    const id = mapper(legacy)
    const make = (kind: NodeKind | 'outline' | 'note', nid: string, title: string, data: unknown, at: number, upAt: number): void => {
      nodes[nid] = {
        id: nid,
        goalId: goal.id,
        kind: kind as NodeKind,
        title,
        createdAt: at,
        updatedAt: upAt,
        data: data as NodeRecord['data'],
      }
      createdAt.set(nid, at)
    }
    const docs = snapshot.docs.filter((d) => d.goalId === goal.id)

    for (const doc of docs) {
      const docId = id(text(doc.file.id))
      make('doc', docId, text(doc.file.title), docData(doc), num(doc.file.createdAt, goal.createdAt), num(doc.file.updatedAt, goal.updatedAt))
      if (doc.dir) moves.push({ from: `${doc.dir}/workspace`, to: `goals/${goal.id}/files/${docId}` })
      if (doc.content.outline) {
        const oid = id(`o:${docId}`)
        attached.set(docId, oid)
        make(
          'outline',
          oid,
          text(doc.file.title),
          {
            intro: text(doc.content.outline.intro),
            children: outlineItems(doc.content.outline.children),
            ...(text(doc.content.outline.guide) ? { guide: text(doc.content.outline.guide) } : {}),
          },
          num(doc.file.createdAt, goal.createdAt),
          num(doc.content.outline.updatedAt, num(doc.file.updatedAt, goal.updatedAt)),
        )
        rawEdges.push({ from: docId, to: oid, createdAt: num(doc.file.createdAt, 0) })
      }
      for (const note of doc.content.notes) {
        const nid = id(note.id)
        // Keep the old note shape for now (local type); a later m7 step persists the body under files/notes.
        make(
          'note',
          nid,
          note.name,
          { content: note.content, ...(note.format ? { format: note.format } : {}), ...(note.summary ? { summary: note.summary } : {}) },
          note.createdAt,
          note.updatedAt,
        )
        rawEdges.push({ from: docId, to: nid, createdAt: note.createdAt })
      }
      for (const sdoc of doc.content.superdocs) {
        const nid = id(sdoc.id)
        make('superdoc', nid, sdoc.name, { html: sdoc.html }, sdoc.createdAt, sdoc.updatedAt)
        rawEdges.push({ from: docId, to: nid, createdAt: sdoc.createdAt })
      }
      for (const exam of doc.content.exams) addExam(exam, docId)
      for (const dep of doc.file.dependencies ?? []) {
        rawEdges.push({ from: docId, to: id(text(dep.to)), slot: text(dep.portKey) || undefined, createdAt: num(dep.createdAt, 0) })
      }
    }

    function addExam(exam: Exam, host?: string): void {
      const nid = id(text(exam.id))
      const data = examDataFrom(exam) ?? { examKind: 'quiz' as const, level: 'medium' as const, minutes: 0, questions: [], attempts: list(exam.attempts) }
      make('exam', nid, text(exam.title, 'Exam'), data, num(exam.createdAt, goal.createdAt), num(exam.createdAt, goal.updatedAt))
      if (host) rawEdges.push({ from: host, to: nid, createdAt: num(exam.createdAt, 0) })
    }

    const ledger = (name: string): Record<string, unknown> | null => snapshot.ledgers[`${goal.id}:${name}`] ?? null

    const detached = ledger('detached')
    for (const note of recs(detached?.notes)) {
      const nid = id(text(note.id))
      make(
        'note',
        nid,
        text(note.name),
        { content: text(note.content), ...(text(note.format) ? { format: text(note.format) } : {}), ...(text(note.summary) ? { summary: text(note.summary) } : {}) },
        num(note.createdAt, goal.createdAt),
        num(note.updatedAt, goal.updatedAt),
      )
    }
    for (const sdoc of recs(detached?.superdocs)) {
      const nid = id(text(sdoc.id))
      make('superdoc', nid, text(sdoc.name), { html: text(sdoc.html) }, num(sdoc.createdAt, goal.createdAt), num(sdoc.updatedAt, goal.updatedAt))
    }

    const outlines = ledger('outlines')
    for (const o of recs(outlines?.outlines)) {
      const nid = id(`o:${text(o.id)}`)
      make('outline', nid, text(o.title), { intro: text(o.intro), children: outlineItems(o.children), ...(text(o.guide) ? { guide: text(o.guide) } : {}) }, num(o.createdAt, goal.createdAt), num(o.updatedAt, goal.updatedAt))
    }

    const videos = ledger('video-nodes')
    for (const v of recs(videos?.nodes)) {
      const nid = id(text(v.id))
      make('video', nid, text(v.title), {
        videoId: text(v.videoId) ? text(v.videoId) : null,
        input: text(v.input),
        ...(v.titleCustomized === true ? { titleCustomized: true } : {}),
        ...(v.confirmed === true ? { confirmed: true } : {}),
      }, num(v.createdAt, goal.createdAt), num(v.updatedAt, goal.updatedAt))
    }

    for (const p of recs(ledger('projects')?.projects)) {
      const nid = id(text(p.id))
      const path = text(p.path)
      make('directory', nid, text(p.title, path), { path, pathKind: text(p.pathKind) || inferPathKind(path) }, num(p.createdAt, goal.createdAt), num(p.updatedAt, goal.updatedAt))
    }

    const fileNodes = ledger('file-nodes')
    for (const f of recs(fileNodes?.nodes)) {
      const nid = id(text(f.id))
      make('file', nid, text(f.title), {
        fileKind: f.fileKind === 'local' ? 'local' : 'web',
        url: text(f.url),
        ...(text(f.domFilter) ? { domFilter: text(f.domFilter) } : {}),
        ...(Array.isArray(f.whitelist) ? { whitelist: f.whitelist } : {}),
        ...(Array.isArray(f.blacklist) ? { blacklist: f.blacklist } : {}),
        ...(f.pureMode === true ? { pureMode: true } : {}),
        ...(text(f.cachedContent) ? { cachedContent: text(f.cachedContent) } : {}),
        ...(typeof f.cachedAt === 'number' ? { cachedAt: f.cachedAt } : {}),
      }, num(f.createdAt, goal.createdAt), num(f.updatedAt, goal.updatedAt))
    }

    for (const c of recs(ledger('classrooms')?.classrooms)) {
      const nid = id(text(c.id))
      make('classroom', nid, text(c.title, 'Classroom'), { course: isRecord(c.course) ? c.course : null }, num(c.createdAt, goal.createdAt), num(c.updatedAt, goal.updatedAt))
    }

    for (const name of ['outlines', 'video-nodes', 'file-nodes', 'classrooms'] as const) {
      for (const e of recs(ledger(name)?.edges)) {
        rawEdges.push({
          from: id(text(e.from)),
          to: id(text(e.to)),
          slot: text(e.portKey) || undefined,
          createdAt: num(e.createdAt, 0),
        })
      }
    }

    for (const item of recs(ledger('knowledge')?.items)) {
      const term = trimmed(item.term)
      if (!term) continue
      const src = text(item.sourceNodeId)
      const sid = src && nodes[id(src)] ? id(src) : undefined
      const entry = { id: text(item.id) || `${goal.id}:${term}`, term, summary: trimmed(item.summary), createdAt: num(item.createdAt, goal.createdAt), ...(sid ? { sourceNodeId: sid } : {}) }
      slice.knowledge[goal.id] = [...(slice.knowledge[goal.id] ?? []), entry]
    }

    const rawPositions = ledger('structure')?.positions
    if (isRecord(rawPositions)) {
      for (const [oldId, p] of Object.entries(rawPositions)) {
        if (oldId.startsWith('entry:')) continue
        if (!isRecord(p)) continue
        const nid = id(oldId)
        if (!nodes[nid]) continue
        positions[nid] = { x: num(p.x, 0), y: num(p.y, 0) }
      }
    }

    const rootId = id(goal.rootNodeId)
    const fallback = Object.values(nodes).filter((n) => n.goalId === goal.id && n.kind === 'doc').sort((a, b) => a.createdAt - b.createdAt)[0]
    slice.goals.push({
      id: goal.id,
      title: goal.title || goal.question,
      question: goal.question,
      rootNodeId: rootId && nodes[rootId]?.kind === 'doc' ? rootId : fallback ? fallback.id : null,
      createdAt: goal.createdAt,
      updatedAt: goal.updatedAt,
    })

    for (const dir of ['static', 'images', 'files']) moves.push({ from: `${goal.dir}/${dir}`, to: `goals/${goal.id}/${dir}` })
  }

  const seen = new Set<string>()
  for (const e of rawEdges) {
    if (!nodes[e.from] || !nodes[e.to]) continue
    let from = e.from
    const toKind = nodes[e.to].kind as string
    if (nodes[from].kind === 'doc' && attached.has(from) && (toKind === 'doc' || toKind === 'outline')) {
      // The possessed outline speaks under its own uuid; but its 'pair edge' to the host is kept verbatim (doc → outline)
      const alt = attached.get(from) as string
      if (alt !== e.to) from = alt
    }
    if (from === e.to) continue
    const key = `${from}\u0000${e.to}\u0000${e.slot ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    const edge: NodeEdge = { from, to: e.to, ...(e.slot ? { slot: e.slot } : {}), createdAt: e.createdAt }
    slice.edges.push(edge)
  }

  for (const exam of snapshot.orphanExams) {
    const goalId = snapshot.goals[0]?.id
    if (!goalId) break
    const nid = text(exam.id)
    if (!nid || nodes[nid]) continue
    const raw = exam as unknown as Record<string, unknown>
    nodes[nid] = {
      id: nid,
      goalId,
      kind: 'exam',
      title: text(exam.title, 'Exam'),
      createdAt: num(raw.createdAt, 0),
      updatedAt: num(raw.updatedAt, 0),
      data: examDataFrom(exam) ?? { examKind: 'quiz', level: 'medium', minutes: 0, questions: [], attempts: [] },
    }
  }

  return {
    slice: { ...slice, nodes, positions, legacyIdMap: legacyAll },
    moves,
  }
}

