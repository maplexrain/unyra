/**
 * Annotation layer for local / workspace **text files**: marks, notes and 'understand'
 * entries are stored here. Same approach as the PDF `usePdfFileNode`, except the anchor
 * is a doc range rather than an in-page rectangle:
 *
 * - When bound to a file node (`fileNodeId` set), **the node is the single source of
 *   truth**: changes write back through `onUpdateNode({ annotations })`; deletions/edits
 *   in the topology card flow back via props.
 * - When unbound (plain external file), fall back to localStorage, keyed by path; at the
 *   moment of binding, merge the local copy into the node so the user's marks on these
 *   files are not lost.
 *
 * Rendering does not touch the body: MarkdownView wraps annotations after render (see
 * lib/annotation); this module only handles persistence.
 */
import { useEffect, useRef, useState } from 'react'
import type { Annotation, AnnotationAnchor, AnnotationPatch, AnnotationStyle } from '../../learn/types'
import {
  annotationAnchorKey,
  annotationAnchorOf,
  annotationDomKey,
  createAnnotation,
} from '../../learn/annotationModel'

const KEY_PREFIX = 'moji:localDocAnnotations:v1:'

function keyOf(path: string): string {
  return KEY_PREFIX + path
}

/** Accept only entries with the right shape: stale garbage in localStorage must not crash the whole document's annotation layer */
function isAnnotation(v: unknown): v is Annotation {
  if (!v || typeof v !== 'object') return false
  const a = v as Annotation
  return typeof a.term === 'string' && typeof a.body === 'string'
}

/**
 * Compare persisted JSON values without depending on object insertion order.
 * Node annotation round-trips pass through sanitizeAnnotationList, which
 * rebuilds objects in a canonical field order; ordinary JSON.stringify would
 * treat that as a change and cause needless state replacement.
 */
function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'undefined'
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => item === undefined ? 'null' : stableJson(item)).join(',')}]`
  }
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(',')}}`
}

function sameAnnotations(a: readonly Annotation[], b: readonly Annotation[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (stableJson(a[i]) !== stableJson(b[i])) return false
  }
  return true
}

export function loadLocalDocAnnotations(path: string): Annotation[] {
  try {
    const raw = localStorage.getItem(keyOf(path))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isAnnotation) : []
  } catch {
    return []
  }
}

export function saveLocalDocAnnotations(path: string, items: Annotation[]): void {
  try {
    if (items.length === 0) localStorage.removeItem(keyOf(path))
    else localStorage.setItem(keyOf(path), JSON.stringify(items))
  } catch {
    /* If it cannot be persisted (quota full / private mode), reading must not be affected */
  }
}

/** At bind time: entries already on the node win; local entries at the same anchor are not copied again */
function mergeAnnotations(nodeItems: Annotation[], localItems: Annotation[]): Annotation[] {
  const has = new Set(nodeItems.map((a) => annotationAnchorKey(annotationAnchorOf(a))))
  const extra = localItems.filter((a) => !has.has(annotationAnchorKey(annotationAnchorOf(a))))
  return extra.length ? [...nodeItems, ...extra] : nodeItems
}

interface Opts {
  path: string
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  onUpdateNode?: (patch: { annotations?: Annotation[] }) => void
}

export function useLocalDocAnnotations({ path, fileNodeId, nodeAnnotations, onUpdateNode }: Opts) {
  const initialHydrationRef = useRef<{ key: string; annotations: Annotation[]; needsNodeWrite: boolean } | null>(null)
  if (!initialHydrationRef.current) {
    const local = loadLocalDocAnnotations(path)
    const node = nodeAnnotations ?? []
    const initial = fileNodeId ? mergeAnnotations(node, local) : local
    initialHydrationRef.current = {
      key: `${path}|${fileNodeId ?? ''}`,
      annotations: initial,
      needsNodeWrite: !!fileNodeId && local.length > 0 && !sameAnnotations(initial, node),
    }
  }
  const initialHydration = initialHydrationRef.current
  const [annotations, setAnnotations] = useState<Annotation[]>(() => initialHydration.annotations)
  const annotationsRef = useRef(annotations)
  annotationsRef.current = annotations

  /** Keep the latest props in a ref so hydration and node write-back in the same round use consistent data */
  const nodeAnnotationsRef = useRef(nodeAnnotations)
  nodeAnnotationsRef.current = nodeAnnotations
  const updateNodeRef = useRef(onUpdateNode)
  updateNodeRef.current = onUpdateNode
  /** The last hydrated 'file + binding identity': re-read on file switch; on binding change, lift the local copy onto the node */
  const hydratedForRef = useRef(initialHydration.key)
  const hydratedBoundRef = useRef(!!fileNodeId)
  const initialNodeWritePendingRef = useRef(initialHydration.needsNodeWrite)
  /** Track the already-consumed node snapshot: a new array with identical content does not overwrite local hydration state. */
  const syncedNodeKeyRef = useRef(`${path}|${fileNodeId ?? ''}`)
  const syncedNodeAnnotationsRef = useRef(nodeAnnotations)

  // File or binding identity changed: reload this file's own annotations; when going from unbound to bound, merge the local copy
  useEffect(() => {
    const key = `${path}|${fileNodeId ?? ''}`
    if (hydratedForRef.current === key) {
      if (initialNodeWritePendingRef.current && updateNodeRef.current) {
        initialNodeWritePendingRef.current = false
        updateNodeRef.current({ annotations: annotationsRef.current })
        saveLocalDocAnnotations(path, [])
      }
      return
    }
    const wasBound = hydratedBoundRef.current
    hydratedForRef.current = key
    hydratedBoundRef.current = !!fileNodeId
    const local = loadLocalDocAnnotations(path)
    let next: Annotation[]
    if (fileNodeId) {
      const node = nodeAnnotationsRef.current ?? []
      next = wasBound ? node : mergeAnnotations(node, local)
      if (!wasBound && local.length && !sameAnnotations(next, node) && updateNodeRef.current) {
        updateNodeRef.current({ annotations: next })
        saveLocalDocAnnotations(path, [])
      }
    } else {
      next = local
    }
    annotationsRef.current = next
    setAnnotations((prev) => (sameAnnotations(prev, next) ? prev : next))
    // Hydrate only when path / binding identity changes; later prop changes are handled by the sync-back effect below
  }, [path, fileNodeId, onUpdateNode])

  // Node annotations were changed elsewhere (deleted / edited in the topology card): sync back to avoid two competing sources of truth
  useEffect(() => {
    if (!fileNodeId) {
      syncedNodeKeyRef.current = `${path}|`
      syncedNodeAnnotationsRef.current = undefined
      return
    }
    const key = `${path}|${fileNodeId}`
    if (syncedNodeKeyRef.current !== key) {
      // First round and identity switch: the hydration above already built state from this node's props.
      syncedNodeKeyRef.current = key
      syncedNodeAnnotationsRef.current = nodeAnnotations
      return
    }
    const next = nodeAnnotations ?? []
    if (sameAnnotations(syncedNodeAnnotationsRef.current ?? [], next)) return
    syncedNodeAnnotationsRef.current = nodeAnnotations
    if (sameAnnotations(annotationsRef.current, next)) return
    annotationsRef.current = next
    setAnnotations(next)
  }, [path, fileNodeId, nodeAnnotations])

  /** User actions persist their own result; prop hydration never writes a stale render back. */
  const commitAnnotations = (next: Annotation[]): void => {
    if (sameAnnotations(annotationsRef.current, next)) return
    annotationsRef.current = next
    setAnnotations(next)
    if (fileNodeId) updateNodeRef.current?.({ annotations: next })
    else saveLocalDocAnnotations(path, next)
  }

  const saveAnnotation = (
    term: string,
    body: string,
    style?: AnnotationStyle,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    existingId?: string,
    id?: string,
  ): void => {
    const prev = annotationsRef.current
    if (existingId) {
      const hit = prev.find((a) => annotationDomKey(a) === existingId)
      if (hit) {
        commitAnnotations(prev.map((a) =>
          a === hit
            ? { ...a, body, ...(style ? { style } : { style: undefined }) }
            : a,
        ))
        return
      }
    }
    commitAnnotations([
      ...prev,
      createAnnotation({
        ...(id ? { id } : {}),
        term,
        body,
        kind: 'note',
        anchor: anchor ?? { type: 'term', term, occurrence: occurrence ?? 0 },
        ...(style ? { style } : {}),
      }),
    ])
  }

  const deleteAnnotation = (id: string): void => {
    const prev = annotationsRef.current
    const next = prev.filter((a) => annotationDomKey(a) !== id)
    commitAnnotations(next)
  }

  /** Patch entry for full-item updates: gloss add/remove/edit, primary gloss and global mark all persist through here */
  const updateAnnotation = (id: string, patch: AnnotationPatch): void => {
    const prev = annotationsRef.current
    const next = prev.map((a) => {
      if (annotationDomKey(a) !== id) return a
      const merged = { ...a, ...patch } as Annotation
      // When turning off global / reverting to local, these two fields must actually disappear; a shallow merge would leave stale ones behind
      if (patch.global !== true) delete merged.global
      if (!patch.localAnchor) delete merged.localAnchor
      if (patch.firstGlossId === null) delete merged.firstGlossId
      if (patch.style === null) delete merged.style
      return merged
    })
    commitAnnotations(next)
  }

  /** 'Understand' entries: keep only one per anchor; when the model rewrites, update the body in place */
  const upsertUnderstand = (term: string, anchor: AnnotationAnchor, body: string): void => {
    const prev = annotationsRef.current
    const key = annotationAnchorKey(anchor)
    const hit = prev.find(
      (a) => annotationAnchorKey(annotationAnchorOf(a)) === key && (a.kind ?? 'understand') === 'understand',
    )
    if (hit) {
      commitAnnotations(prev.map((a) => (a === hit ? { ...a, body, thread: [] } : a)))
      return
    }
    commitAnnotations([
      ...prev,
      createAnnotation({ term, body, kind: 'understand', anchor, thread: [] }),
    ])
  }

  return { annotations, saveAnnotation, deleteAnnotation, updateAnnotation, upsertUnderstand }
}
