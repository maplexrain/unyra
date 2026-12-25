/** This file owns: reference scanning — parsing of the `moji:static/<uuid>` spelling, and "who references this resource". */

import type { LearnStore } from '../types'
import { notesOf, nodesOf } from '../v4/view'
import { nodePathOf } from '../paths'
import { resourcesOf } from './ops'
import type { ResourceRef } from './types'

/** Protocol prefix for referencing a resource in a document: `![caption](unyra:static/<uuid>)` */
export const STATIC_SCHEME = 'unyra:static/'

/* ---------- Reference scan ---------- */

/** The spelling that references a resource in a document */
export const staticToken = (uuid: string): string => STATIC_SCHEME + uuid

/** Take the uuid out of a markdown link address; null if not a resource reference */
export function uuidFromHref(href: string): string | null {
  const h = href.trim()
  let prefixLen = 0
  if (h.startsWith('unyra:static/')) prefixLen = 'unyra:static/'.length
  else if (h.startsWith('moji:static/')) prefixLen = 'moji:static/'.length
  else return null
  const uuid = h.slice(prefixLen).split(/[?#]/)[0].trim()
  return /^[A-Za-z0-9_-]+$/.test(uuid) ? uuid : null
}

/** Which uuids a passage of body references (by occurrence count) */
export function uuidsIn(text: string): Map<string, number> {
  const out = new Map<string, number>()
  const re = /(?:unyra|moji):static\/([A-Za-z0-9_-]+)/g
  for (const m of text.matchAll(re)) out.set(m[1], (out.get(m[1]) ?? 0) + 1)
  return out
}

/**
 * Who references this resource.
 *
 * The scan covers the **whole library**, not just this goal: a resource belongs to a
 * goal, but a document may reference it across goals (e.g. reusing an illustration from
 * goal A in one's own notes). The cross-goal spots are marked foreign, so deletion knows
 * it would break someone else's document.
 */
export function scanRefs(store: LearnStore, uuid: string): ResourceRef[] {
  const out: ResourceRef[] = []
  const ownerGoal = store.goals.find((g) => resourcesOf(store, g.id).some((r) => r.uuid === uuid))?.id ?? null
  for (const node of nodesOf(store)) {
    // Teaching document + every note of this node: notes are one file per note, so the reference may land in any one of them
    const entries: Array<{ kind: 'teaching' | 'note'; note?: string; text: string }> = [
      { kind: 'teaching', text: node.docs?.teaching ?? '' },
      ...notesOf(node).map((n) => ({ kind: 'note' as const, note: n.name, text: n.content })),
    ]
    for (const entry of entries) {
      if (!entry.text) continue
      const count = uuidsIn(entry.text).get(uuid)
      if (!count) continue
      out.push({
        nodeId: node.id,
        path: nodePathOf(store, node.goalId, node.id),
        title: node.title,
        doc: entry.kind,
        docLabel: entry.note ? 'Note "' + entry.note + '"' : 'Teaching document',
        count,
        foreign: ownerGoal !== null && node.goalId !== ownerGoal,
      })
    }
  }
  return out.sort((a, b) => b.count - a.count)
}

/** How many places a resource is referenced (for the manifest list) */
export const refCountOf = (store: LearnStore, uuid: string): number =>
  scanRefs(store, uuid).reduce((sum, r) => sum + r.count, 0)
