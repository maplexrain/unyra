/**
 * **Read-only parser** for the V3 on-disk shape (migration-only, one-shot).
 *
 * Why not call V3's `parseDocs` directly: that chain pulls through `learn/outline → learn/graph →
 * learn/layout` in reverse into modules V4 does not need (the normalization layer also pulls UI
 * constants). Here only the on-disk shape is recognized, `parts` parsed ourselves, matching the
 * convention of `files/nodeFile.contentOfParts` (unrecognized segments are dropped).
 */

import type { StorageEntry } from '../native'
import type { NoteFile, SuperDocFile } from '../../learn/types'
import type { Exam } from '../../learn/exam/types'

export interface V3Part {
  kind?: string
  name?: string
  id?: string
  format?: string
  body?: unknown
  summary?: string
  createdAt?: number
  updatedAt?: number
}

export interface V3Dependency {
  to?: string
  createdAt?: number
  portKey?: string
}

export interface V3NodeFile {
  id?: string
  title?: string
  key?: string
  description?: string
  status?: string
  origin?: string
  createdAt?: number
  updatedAt?: number
  annotations?: unknown
  notepads?: unknown
  aiqaChats?: unknown
  tint?: unknown
  lastStudiedAt?: number
  dependencies?: V3Dependency[]
  parts?: V3Part[]
  goal?: { id?: string; question?: string; createdAt?: number; updatedAt?: number }
}

export interface V3Content {
  teaching: string
  outline?: { intro?: string; children?: unknown[]; guide?: string; updatedAt?: number }
  notes: NoteFile[]
  superdocs: SuperDocFile[]
  exams: Exam[]
}

export interface V3Doc {
  goalId: string
  /** Legacy outline entry (position from the heading-tree era; needed on migration) */
  dirName: string
  dir: string
  file: V3NodeFile
  content: V3Content
}

export interface V3Goal {
  id: string
  title: string
  question: string
  rootNodeId: string
  createdAt: number
  updatedAt: number
  /** Legacy target directory (`docs/{segment}`) */
  dir: string
}

export interface V3Snapshot {
  goals: V3Goal[]
  docs: V3Doc[]
  /** Target-level ledger: file name (without .json) → raw JSON */
  ledgers: Record<string, Record<string, unknown> | null>
  /** Orphan exams under root-level exams/ (not read by the V3 runtime; collected as-is on migration) */
  orphanExams: Exam[]
  /** Legacy state.json (tabs / drafts / favorites and other UI state) */
  state: Record<string, unknown> | null
}

export interface V3Reader {
  listDir: (rel: string) => Promise<StorageEntry[]>
  readText: (rel: string) => Promise<string | null>
}

const LEDGERS = [
  'detached',
  'outlines',
  'video-nodes',
  'projects',
  'file-nodes',
  'classrooms',
  'knowledge',
  'structure',
]

function parseJson(text: string | null): Record<string, unknown> | null {
  if (!text) return null
  try {
    const v = JSON.parse(text) as unknown
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d)
const ts = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** parts → content (same convention as V3 `contentOfParts`: duplicates keep only the first; missing-id widgets are filled in on the spot) */
export function decodeParts(parts: V3Part[] | undefined, base: { createdAt: number; updatedAt: number }): V3Content {
  const out: V3Content = { teaching: '', notes: [], superdocs: [], exams: [] }
  const seen = new Set<string>()
  for (const part of parts ?? []) {
    if (!part || typeof part !== 'object') continue
    if (part.kind === 'teaching' && typeof part.body === 'string') {
      out.teaching = part.body
      continue
    }
    if (part.kind === 'outline') {
      const body = part.body
      if (body && typeof body === 'object' && !Array.isArray(body)) out.outline = body as V3Content['outline']
      continue
    }
    if (part.kind === 'note') {
      const name = str(part.name).trim()
      if (!name || seen.has(`n:${name.toLowerCase()}`)) continue
      seen.add(`n:${name.toLowerCase()}`)
      out.notes.push({
        id: str(part.id) || crypto.randomUUID(),
        name,
        content: typeof part.body === 'string' ? part.body : '',
        ...(typeof part.format === 'string' ? { format: part.format as NoteFile['format'] } : {}),
        ...(str(part.summary) ? { summary: str(part.summary) } : {}),
        createdAt: ts(part.createdAt, base.createdAt),
        updatedAt: ts(part.updatedAt, base.updatedAt),
      })
      continue
    }
    if (part.kind === 'superdoc') {
      const name = str(part.name).trim()
      if (!name || seen.has(`s:${name.toLowerCase()}`)) continue
      seen.add(`s:${name.toLowerCase()}`)
      out.superdocs.push({
        id: str(part.id) || crypto.randomUUID(),
        name,
        html: typeof part.body === 'string' ? part.body : '',
        createdAt: ts(part.createdAt, base.createdAt),
        updatedAt: ts(part.updatedAt, base.updatedAt),
      })
      continue
    }
    if (part.kind === 'exam') {
      const exam = part.body as Exam | null
      if (!exam || typeof exam !== 'object' || typeof exam.id !== 'string' || seen.has(`e:${exam.id}`)) continue
      seen.add(`e:${exam.id}`)
      out.exams.push(exam)
    }
  }
  return out
}

/** `docs/{target}/{node}/{node}.node.json` and root node `docs/{target}/{target}.node.json` */
function isNodeFileName(name: string, dirName: string): boolean {
  return name.endsWith('.node.json') && name.slice(0, -'.node.json'.length) === dirName
}

export async function readV3(reader: V3Reader): Promise<V3Snapshot> {
  const snapshot: V3Snapshot = { goals: [], docs: [], ledgers: {}, orphanExams: [], state: parseJson(await reader.readText('state.json')) }
  const goalDirs = (await reader.listDir('docs')).filter((e) => e.dir)

  for (const goalDir of goalDirs) {
    const dir = `docs/${goalDir.name}`
    const goalJson = parseJson(await reader.readText(`${dir}/goal.json`))
    const entries = await reader.listDir(dir)
    const files: Array<{ dirName: string; file: V3NodeFile }> = []

    for (const entry of entries) {
      const rel = entry.dir ? `${dir}/${entry.name}/${entry.name}.node.json` : `${dir}/${entry.name}`
      const dirName = entry.dir ? entry.name : entry.name.replace(/\.node\.json$/, '')
      if (!isNodeFileName(rel.slice(rel.lastIndexOf('/') + 1), dirName)) continue
      const file = parseJson(await reader.readText(rel))
      if (file && typeof file.id === 'string' && file.id) files.push({ dirName, file: file as V3NodeFile })
    }

    const goalId = str(goalJson?.id) || str(files.find((f) => f.file.goal?.id)?.file.goal?.id)
    if (!goalId) continue
    const root = files.find((f) => f.file.goal?.id === goalId)
    snapshot.goals.push({
      id: goalId,
      title: str(goalJson?.title) || str(root?.file.title),
      question: str(goalJson?.question) || str(root?.file.goal?.question) || str(root?.file.title),
      rootNodeId: str(goalJson?.rootNodeId) || str(root?.file.id),
      createdAt: ts(goalJson?.createdAt, ts(root?.file.createdAt, Date.now())),
      updatedAt: ts(goalJson?.updatedAt, ts(root?.file.updatedAt, Date.now())),
      dir,
    })

    for (const { dirName, file } of files) {
      if (!file.id) continue
      // Root nodes have no own subdirectory: their node.json sits in the target directory, and the workspace lives there too
      const rootId = str(goalJson?.rootNodeId) || str(root?.file.id)
      snapshot.docs.push({
        goalId,
        dirName,
        dir: file.id === rootId ? dir : `${dir}/${dirName}`,
        file,
        content: decodeParts(file.parts, { createdAt: ts(file.createdAt, 0), updatedAt: ts(file.updatedAt, 0) }),
      })
    }

    for (const name of LEDGERS) {
      const json = parseJson(await reader.readText(`${dir}/${name}.json`))
      if (json) snapshot.ledgers[`${goalId}:${name}`] = json
    }
  }

  const examEntries = await reader.listDir('exams')
  for (const entry of examEntries) {
    if (entry.dir) continue
    const exam = parseJson(await reader.readText(`exams/${entry.name}`))
    if (exam && typeof exam.id === 'string') snapshot.orphanExams.push(exam as unknown as Exam)
  }

  return snapshot
}
