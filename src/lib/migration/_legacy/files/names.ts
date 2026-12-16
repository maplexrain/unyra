// @ts-nocheck
/** What this file owns: filename rules when nodes are persisted — teaching docs, note files, and legacy-layout note suffixes. */

import { NOTES_SUFFIX } from '../layout'
import { sanitizeSegment } from '../segments'

/** Suffix for legacy-layout note documents (`{node}.笔记.md`). Only used to read back old data; no longer written */
export const LEGACY_NOTE_SUFFIX = '.笔记'

/**
 * Filename for a teaching document in that directory (`{node}.md`).
 *
 * Notes don't go through it: a node has multiple notes, whose filename is 'directory +
 * note name' (see noteFileName). The two paths must stay separate — teaching docs are
 * 'node.md', notes are 'node.notes/note.md'; the latter has an extra level, so note names
 * can never shadow teaching docs.
 */
export function docFileName(base: string): string {
  return `${base}.md`
}

/**
 * Outline filename (`{node}.outline.json`).
 *
 * Paired one-to-one with the teaching document: both are created together when a node is
 * created (see OutlineDoc and addNode in graph/nodes). It's structured JSON, not Markdown —
 * an outline opens in the tab as an interactive page, not source/preview. It uses the
 * `.outline.json` suffix instead of being tucked into meta.json: it's a content file at the
 * same level as the teaching document (the mentor writes the whole thing, the interactive
 * page reads it whole); meta should hold metadata only.
 */
export function outlineFileName(base: string): string {
  return `${base}.outline.json`
}

/**
 * Relative path of one note under that directory: `{node}.notes/{note name}.md`.
 *
 * The name is sanitized here once more (the in-memory name is already valid; this is a
 * fallback): if any path missed normalization, it's still blocked before persisting, so
 * an illegal filename can't be written.
 */
export function noteFileName(base: string, name: string): string {
  return `${base}${NOTES_SUFFIX}/${sanitizeSegment(name)}.md`
}

