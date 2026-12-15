/**
 * Data wiring for 'annotation stats': the button lives in the document page's existing left
 * toolbar (DocFloat); the annotations themselves and their 'locate / edit / delete' are
 * provided by each body carrier (node document, local file browser page).
 *
 * Following the `setNoteOpener` pattern in note/useAnnotationLayer: register at module level
 * and subscribe for values, so props do not need to thread from GroupBody through DocFloat
 * and back just for one entry.
 *
 * Why slots are split by scope (tab id): a DocFloat in one pane should only see the annotations
 * of **that tab**. Earlier there was a single global slot; when two panes opened a node
 * document and a local file, the later-mounted one displaced the earlier one — users saw 'the
 * local file clearly has marks, but the count is 0'.
 *
 * `undefined` means this pane has no carrier that can count annotations; DocFloat hides the
 * button accordingly.
 */
import { useSyncExternalStore } from 'react'
import type { Annotation } from '../../learn/types'

export interface AnnotHost {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  onEdit: (a: Annotation) => void
  onDelete: (a: Annotation) => void
}

const DEFAULT_SCOPE = ''
const hosts = new Map<string, AnnotHost>()
const subs = new Set<() => void>()

/**
 * Whether two annotations count as the same entry to the stats list.
 *
 * Annotations are rebuilt as fresh objects and arrays on every knowledge-base refill (see
 * knowledgeAnnotations), and body components re-render frequently on scroll. Comparing object
 * identity alone would make setAnnotHost see a change every round, repeatedly waking
 * DocFloat's useSyncExternalStore and eventually triggering Maximum update depth exceeded.
 * The stats list only reads these fields, so comparing them is enough.
 */
function sameAnnotation(a: Annotation, b: Annotation): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.term === b.term &&
      a.body === b.body &&
      a.kind === b.kind &&
      a.occurrence === b.occurrence &&
      a.pageNum === b.pageNum)
  )
}

function sameAnnotations(a: readonly Annotation[], b: readonly Annotation[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!sameAnnotation(a[i], b[i])) return false
  return true
}

function scopeKey(scope?: string): string {
  return scope ?? DEFAULT_SCOPE
}

export function setAnnotHost(next: AnnotHost | undefined): void
export function setAnnotHost(scope: string | undefined, next: AnnotHost | undefined): void
export function setAnnotHost(
  scopeOrHost: string | AnnotHost | undefined,
  maybeHost?: AnnotHost,
): void {
  // Legacy calls (one argument) fall to the default slot; calls with scope must pass both arguments explicitly
  const scoped = arguments.length >= 2
  const key = scoped ? scopeKey(scopeOrHost as string | undefined) : DEFAULT_SCOPE
  const next = scoped ? maybeHost : (scopeOrHost as AnnotHost | undefined)
  const current = hosts.get(key)
  if (current === next) return
  /*
   * Annotation content is unchanged; only the array / callback identity changed: **keep the old
   * host object** and do not notify subscribers. Callbacks go through each page's ref, so old
   * closures still reach the latest functions; keeping the old host does not go stale.
   */
  if (current && next && sameAnnotations(current.annotations, next.annotations)) return
  if (next) hosts.set(key, next)
  else hosts.delete(key)
  for (const fn of subs) fn()
}

function subscribe(fn: () => void): () => void {
  subs.add(fn)
  return () => {
    subs.delete(fn)
  }
}

export function useAnnotHost(scope?: string): AnnotHost | undefined {
  const key = scopeKey(scope)
  return useSyncExternalStore(
    subscribe,
    () => hosts.get(key),
    () => hosts.get(key),
  )
}
