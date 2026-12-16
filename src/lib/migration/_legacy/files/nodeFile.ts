// @ts-nocheck
/**
 * What this file owns: **the on-disk shape of one node** — merging the seven previously scattered
 * files (body .md, outline .outline.json, meta.json, notes/*.md, superdocs/*.html, exams/*.json)
 * into **one** `{node}.node.json`.
 *
 * ## Why merge
 *
 * In the old layout 'one content type per landing spot'; each new widget type meant another set of
 * directory/naming/name-collision/migration rules, and exams plus superdocs were **dual-written**
 * (separate file + a full copy in meta.json), with read-back dedup by id. After the merge: one node,
 * one file; file count no longer grows with widget types, and adding a widget is just one more entry
 * in `parts`.
 *
 * ## Why the file name choice
 *
 * `{dir}.node.json` rather than `{dir}.json`: the target directory already holds ledger files such
 * as `chat.json` / `reading.json` / `structure.json`, and a target named 'chat' would collide with
 * `chat.json`. The `.node.json` suffix separates node files from target-level ledgers outright, and
 * makes 'this is a node' obvious at a glance.
 *
 * ## Why parts is an array
 *
 * Names may contain `:`, `/`, spaces; object keys would need escaping. An array has no collision,
 * and **order is list order** (note ordering no longer needs a separate name list); count is single
 * digits, so linear search does not matter.
 */

import type { Exam } from '../exam'
import { normalizeOutline } from '../outline'
import type { AiqaChatSession, DocNotepadItem, KnowledgeNode, NoteFile, OutlineDoc, SuperDocFile } from '../types'
import { normalizeNoteFormat } from '../noteFormat'
import { at, jsonText } from './meta'

export const NODE_FILE_VERSION = 3

/** Node file extension (with leading dot) */
export const NODE_FILE_SUFFIX = '.node.json'

export type PartKind = 'teaching' | 'outline' | 'note' | 'exam' | 'superdoc'

/** One content segment in a node */
export interface NodePart {
  kind: PartKind
  /** Note name / superdoc name / exam id; teaching and outline have no name (one per node) */
  name?: string
  /**
   * Persistent uuid of the note / superdoc (= their node identity in the node universe). Filled in on
   * the spot when missing at read-back; the supplied id persists on the next write and stays stable
   * afterward.
   */
  id?: string
  format: 'markdown' | 'json' | 'html' | 'text' | 'typst'
  body: unknown
  /** Note summary (≤200 chars, shown on the note card in the node universe); absent if never generated */
  summary?: string
  createdAt?: number
  updatedAt?: number
}

/** Everything one node holds on disk */
export interface NodeFile {
  version: number
  id: string
  /** Data node kind; currently only doc (knowledge node), registry in learn/nodeKinds */
  type: 'doc'
  title: string
  key: string
  description: string
  status: string
  origin: string
  createdAt: number
  updatedAt: number
  annotations: unknown
  /** Inline note (Notepad) collection; each item is inserted at the body's blockIndex, data fully independent of the body source */
  notepads?: DocNotepadItem[]
  /** AIQA assessment block sessions (indexed by block id); stores no body, persisted independently on the node */
  aiqaChats?: Record<string, AiqaChatSession>
  /** Dependency edges (I am from, these are to) — same convention as the old meta.json; edges still live in the node's own file */
  dependencies: Array<{ to: string; createdAt: number; portKey?: string; toOutline?: true }>
  parts: NodePart[]
  /** Study state: not written when never assessed (same reason as the old meta.json) */
  learning?: unknown
  /** Mind-map background tint (see types' tint) */
  tint?: unknown
  /** Goal info lives only in the root node file: one goal per document, the root node is that document */
  goal?: { id: string; question: string; createdAt: number; updatedAt: number }
}

/**
 * Node → parts.
 *
 * The teaching document is **always written once** (even an empty string): it is the node's body,
 * and other tools and the 'generate document' button navigate by it. Outline is written only when it
 * really exists. Notes / superdocs / exams go one entry each in original order.
 */
export function partsOfNode(node: KnowledgeNode, exams: readonly Exam[]): NodePart[] {
  const parts: NodePart[] = [
    { kind: 'teaching', format: 'markdown', body: node.docs?.teaching ?? '' },
  ]
  if (node.outline) parts.push({ kind: 'outline', format: 'json', body: node.outline })
  for (const note of node.notes ?? []) {
    parts.push({
      kind: 'note',
      id: note.id,
      name: note.name,
      format: note.format ?? 'markdown',
      body: note.content,
      ...(note.summary ? { summary: note.summary } : {}),
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    })
  }
  for (const sdoc of node.superdocs ?? []) {
    parts.push({
      kind: 'superdoc',
      id: sdoc.id,
      name: sdoc.name,
      format: 'html',
      body: sdoc.html,
      createdAt: sdoc.createdAt,
      updatedAt: sdoc.updatedAt,
    })
  }
  for (const exam of exams) {
    parts.push({ kind: 'exam', name: exam.id, format: 'json', body: exam })
  }
  return parts
}

/** Content split out of one node file (parse side) */
export interface NodeContent {
  teaching: string
  outline?: OutlineDoc
  notes: NoteFile[]
  superdocs: SuperDocFile[]
  exams: Exam[]
}

/**
 * parts → content.
 *
 * Fault tolerance matches the old read-back: unrecognized kinds are dropped, notes/superdocs
 * missing names are dropped, duplicate names keep only the first. On missing timestamps fall back to
 * the node's own createdAt/updatedAt (a hand-edited file must not turn sorting into NaN).
 */
export function contentOfParts(parts: readonly NodePart[], base: { createdAt: number; updatedAt: number }): NodeContent {
  let teaching = ''
  let outline: NodeContent['outline']
  const notes: NoteFile[] = []
  const superdocs: SuperDocFile[] = []
  const exams: Exam[] = []
  const seenNotes = new Set<string>()
  const seenDocs = new Set<string>()
  const seenExams = new Set<string>()

  for (const part of parts) {
    if (!part || typeof part !== 'object') continue
    switch (part.kind) {
      case 'teaching': {
        if (typeof part.body === 'string') teaching = part.body
        break
      }
      case 'outline': {
        const parsed = normalizeOutline(part.body)
        if (parsed) outline = parsed
        break
      }
      case 'note': {
        const name = typeof part.name === 'string' ? part.name.trim() : ''
        if (!name || seenNotes.has(name.toLowerCase())) break
        seenNotes.add(name.toLowerCase())
        const format = normalizeNoteFormat(part.format)
        notes.push({
          id: typeof part.id === 'string' && part.id ? part.id : crypto.randomUUID(),
          name,
          content: typeof part.body === 'string' ? part.body : '',
          ...(format ? { format } : {}),
          ...(typeof part.summary === 'string' && part.summary ? { summary: part.summary } : {}),
          createdAt: at(part.createdAt) || base.createdAt,
          updatedAt: at(part.updatedAt) || at(part.createdAt) || base.updatedAt,
        })
        break
      }
      case 'superdoc': {
        const name = typeof part.name === 'string' ? part.name.trim() : ''
        if (!name || seenDocs.has(name.toLowerCase())) break
        seenDocs.add(name.toLowerCase())
        superdocs.push({
          id: typeof part.id === 'string' && part.id ? part.id : crypto.randomUUID(),
          name,
          html: typeof part.body === 'string' ? part.body : '',
          createdAt: at(part.createdAt) || base.createdAt,
          updatedAt: at(part.updatedAt) || at(part.createdAt) || base.updatedAt,
        })
        break
      }
      case 'exam': {
        const exam = part.body as Exam | null
        if (!exam || typeof exam !== 'object' || typeof exam.id !== 'string' || !exam.id) break
        if (seenExams.has(exam.id)) break
        seenExams.add(exam.id)
        exams.push(exam)
        break
      }
      default:
        break
    }
  }

  return {
    teaching,
    ...(outline ? { outline } : {}),
    notes,
    superdocs,
    exams,
  }
}

/** Node file text (same indentation as jsonText, for human inspection) */
export function nodeFileText(file: NodeFile): string {
  return jsonText(file)
}

