// @ts-nocheck
/** What this file owns: the meta.json shape (MetaFile) and a few helpers for persisted JSON — version, serialization, fault-tolerant read. */

import type { TmpEntry } from '../types'

export const META_VERSION = 1
export const CHAT_VERSION = 1
export const TMP_VERSION = 1

export interface MetaFile {
  version: number
  id: string
  title: string
  key: string
  description: string
  status: string
  origin: string
  createdAt: number
  updatedAt: number
  annotations: unknown
  dependencies: Array<{ to: string; createdAt: number; portKey?: string; toOutline?: true }>
  exams: unknown
  /**
   * Study state (self-assessment / mastery / error memory / review record).
   * Nodes never assessed do not write this field: JSON.stringify drops undefined outright, so
   * 'never tested' and 'tested and empty' are still two different things in the file.
   */
  learning?: unknown
  /**
   * Review plan (see learn/review): created automatically when a node first becomes mastered.
   * Nodes without a review plan do not write this field (same reason as learning).
   */
  review?: unknown
  /**
   * Note list: **names and timestamps only, body is not here**.
   *
   * The body stays one .md per note (`notes/{name}.md`) — that is what users open, edit, and
   * copy directly; storing another copy of the content in metadata is the old 'same thing
   * stored twice' problem again.
   * Names and timestamps are kept here for **stable order**: the directory list order is decided
   * by the filesystem (see the end of parseDocs); without recording them, note order shifts on
   * every launch and users think some are lost.
   */
  notes?: Array<{ name: string; createdAt: number; updatedAt: number }>
  /**
   * Superdocs (interactive HTML, see SuperDocFile) are **stored whole in meta**.
   *
   * The opposite tradeoff from notes: a note body is 'what the user opens and edits directly',
   * so it becomes an .md; a superdoc is an interactive artifact for the renderer (its script
   * only works in the sandbox iframe; opening it in the file manager is useless), a single
   * file has no benefit and adds the 'meta list and file body split apart' risk, so it does
   * not persist as a standalone file and does not go through diff. Omit this field when there
   * is no superdoc.
   */
  superdocs?: unknown
  goal?: { id: string; question: string; createdAt: number; updatedAt: number }
}

export const jsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

/** Persisted text for transient variables; empty string when no entries (caller skips writing the file based on this) */
export const tmpText = (entries: Record<string, TmpEntry> | undefined): string =>
  entries && Object.keys(entries).length ? jsonText({ version: TMP_VERSION, entries }) : ''

export function parseJson<T>(text: string | undefined): T | null {
  if (!text) return null
  try {
    const data = JSON.parse(text) as T | null
    return data && typeof data === 'object' ? data : null
  } catch {
    return null
  }
}

/** Timestamp fields may be missing (hand-edited files); treat as 0 when sorting, so NaN does not scramble the order */
export const at = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

