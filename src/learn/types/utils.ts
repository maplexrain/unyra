/**
 * Small value helpers for node documents (ported verbatim from learn/types.ts, still
 * re-exported by name through the learn/types facade): readers with fallbacks — notesOf /
 * docOf / superDocsOf. Depends only on types/node types via `import type`; no value-level
 * dependency.
 */

import type { DocKind, NodeDocs, NoteFile, SuperDocFile } from './node'

/** All superdocs of a node; treated as an empty array on old nodes without this field */
export function superDocsOf(node: { superdocs?: SuperDocFile[] }): SuperDocFile[] {
  return node.superdocs ?? []
}

/** All notes of a node; treated as an empty array on old data without this field */
export function notesOf(node: { notes?: NoteFile[] }): NoteFile[] {
  return node.notes ?? []
}

/**
 * Take the body of a given document of a node.
 *
 * 'note' takes the **first note**: this function is for callers that only care "is there
 * content / take a passage of context" (the agent's default note, context for segment
 * questions, etc.). To name a specific note, go through learn/notes findNote or the
 * "note / name" addressing in paths — do not add a second parameter here, which would
 * scatter "which one" to every call site.
 */
export function docOf(node: { docs: NodeDocs; notes?: NoteFile[] }, kind: DocKind): string {
  if (kind === 'note') return node.notes?.[0]?.content ?? ''
  return node.docs?.teaching ?? ''
}
