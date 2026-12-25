/**
 * The layer that lands PDF reading data on the "file node": annotations, OCR cache, and
 * node-creation actions.
 *
 * PdfDocView only paints the pages; "where this PDF's annotations come from and where they
 * are written" lives independently here, because:
 * - once a node is bound, the **single source of truth is on the node** (localStorage is no
 *   longer written); only when unbound does it fall back to local staging;
 * - deletions / edits in the topology card stats flow back from props, and the two sources
 *   must converge into one;
 * - the OCR cache merges back per page, so concurrent recognition of multiple pages must not
 *   overwrite each other.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../../../i18n'
import type { Annotation } from '../../../learn/types'
import type { FileOcrCache, FileOcrPage } from '../../../learn/v4/model'
import {
  annotationsFromNode,
  annotationsToNode,
  loadPdfAnnotations,
  savePdfAnnotations,
  type PdfAnnotation,
} from './pdfAnnotations'
import {
  clearPdfOcrCache,
  emptyOcrCache,
  loadPdfOcrCache,
  mergeOcrCaches,
  savePdfOcrCache,
  withOcrPage,
} from './pdfOcrCache'

export interface PdfNodeSeed {
  annotations: Annotation[]
  ocrCache?: FileOcrCache
}

export interface PdfFileNodeDeps {
  path: string
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  nodeOcrCache?: FileOcrCache
  onUpdateNode?: (patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => void
  onCreateNode?: (
    path: string,
    title: string,
    seed?: PdfNodeSeed,
  ) => Promise<{ nodeId: string } | null> | void
  onToast?: (msg: string) => void
  title: string
}

export function usePdfFileNode({
  path,
  fileNodeId,
  nodeAnnotations,
  nodeOcrCache,
  onUpdateNode,
  onCreateNode,
  onToast,
  title,
}: PdfFileNodeDeps) {
  const [annotations, setAnnotations] = useState<PdfAnnotation[]>(() =>
    fileNodeId ? annotationsFromNode(nodeAnnotations) : loadPdfAnnotations(path),
  )
  const [hydratedPath, setHydratedPath] = useState(path)
  /**
   * The OCR cache follows the **local copy**: node props are just a snapshot flowing back.
   * Previously every render overwrote the ref from props, and scroll-triggered re-renders
   * would wipe pages just written but not yet flowed back, showing as "recognized pages
   * inexplicably losing their cache again".
   */
  const [ocrCache, setOcrCache] = useState<FileOcrCache>(() => {
    const local = loadPdfOcrCache(path) ?? emptyOcrCache()
    return fileNodeId ? mergeOcrCaches(local, nodeOcrCache) : local
  })
  /** Immediate base for concurrent multi-page recognition (state waits for the next render, too slow) */
  const ocrCacheRef = useRef<FileOcrCache>(ocrCache)
  /** Clear-cache timestamp: node-flowed pages older than it are not taken back, so in-flight OCR cannot revive old pages */
  const clearedAtRef = useRef(0)
  /** The write-back function is a new arrow each render: a ref avoids the "persist effect runs every render" loop */
  const updateNodeRef = useRef(onUpdateNode)
  updateNodeRef.current = onUpdateNode
  /**
   * IDs that exist in the node snapshot seen by this hook. Anything in local state but not in
   * this set was created locally after that snapshot (write-back still in flight) and must be
   * kept. Anything that *was* in the snapshot and disappeared from it was deleted elsewhere
   * (e.g. the 释义库 page) and must NOT be kept/merged back, otherwise deletions resurrect.
   */
  const knownNodeIdsRef = useRef<Set<string>>(
    new Set(fileNodeId ? annotationsFromNode(nodeAnnotations).map((a) => a.id) : []),
  )
  const annotationsRef = useRef(annotations)
  annotationsRef.current = annotations
  /** Set when node props just changed and the local sync state update is pending: skip the same-commit stale write */
  const nodeSyncPendingRef = useRef(false)

  // Switching file / node identity: read back this own copy's annotations and OCR cache; update hydratedPath first so the persist effect does not write to the wrong file
  useEffect(() => {
    const next = fileNodeId ? annotationsFromNode(nodeAnnotations) : loadPdfAnnotations(path)
    annotationsRef.current = next
    nodeSyncPendingRef.current = false
    setAnnotations(next)
    setHydratedPath(path)
    lastNodeJsonRef.current = ''
    lastWrittenJsonRef.current = ''
    lastWrittenListRef.current = null
    knownNodeIdsRef.current = new Set(fileNodeId ? next.map((a) => a.id) : [])
    const local = loadPdfOcrCache(path) ?? emptyOcrCache()
    const initialOcr = fileNodeId ? mergeOcrCaches(local, nodeOcrCache) : local
    ocrCacheRef.current = initialOcr
    setOcrCache(initialOcr)
    clearedAtRef.current = 0
    // Reset only when switching file / node identity: later changes to nodeAnnotations / nodeOcrCache are handled by the sync effect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, fileNodeId])

  // Annotations on the node were edited elsewhere (deletion / edit in topology card stats): sync
  // them back so the two sources do not fight. Only accept "content really changed":
  // nodeAnnotations is a fresh array recomputed on every parent render; matching by identity would
  // wipe the mark just landed locally but not yet written back with an old snapshot — the mark
  // flashes and disappears.
  const lastNodeJsonRef = useRef<string>('')
  /** Annotation JSON of the previous version actually written back to the node: no back-and-forth rewrite when the node flow-back has cleaning differences */
  const lastWrittenJsonRef = useRef<string>('')
  /** Local array when that version was written: running the same array again can only be node flow-back, not another user edit */
  const lastWrittenListRef = useRef<PdfAnnotation[] | null>(null)
  useEffect(() => {
    if (!fileNodeId) return
    const next = annotationsFromNode(nodeAnnotations)
    const json = JSON.stringify(next)
    if (json === lastNodeJsonRef.current) return
    lastNodeJsonRef.current = json
    const prevKnown = knownNodeIdsRef.current
    const nodeIds = new Set(next.map((a) => a.id))
    knownNodeIdsRef.current = nodeIds
    const prev = annotationsRef.current
    if (JSON.stringify(prev) === json) return
    // Only keep genuinely local-new annotations (never part of any node snapshot). Previously
    // known annotations absent from the new snapshot were deleted externally and must stay gone.
    const localOnly = prev.filter((a) => !nodeIds.has(a.id) && !prevKnown.has(a.id))
    const merged = localOnly.length ? [...next, ...localOnly] : next
    if (JSON.stringify(prev) === JSON.stringify(merged)) return
    annotationsRef.current = merged
    nodeSyncPendingRef.current = true
    setAnnotations(merged)
  }, [fileNodeId, nodeAnnotations])

  // OCR cache flowing back from the node: merge only pages newer than local; pages just written locally but not yet flowed back are not wiped
  useEffect(() => {
    if (!fileNodeId) return
    const base = ocrCacheRef.current
    const merged = mergeOcrCaches(base, nodeOcrCache, { ignoreBefore: clearedAtRef.current })
    if (merged === base) return
    ocrCacheRef.current = merged
    setOcrCache(merged)
  }, [fileNodeId, nodeOcrCache])

  useEffect(() => {
    if (hydratedPath !== path) return
    // External node deletion/edit arrived: annotations still holds the pre-sync snapshot in this
    // commit; skip this pass so we don't write the old (resurrected) list back before the synced state renders.
    if (nodeSyncPendingRef.current) {
      nodeSyncPendingRef.current = false
      return
    }
    if (fileNodeId) {
      // Once bound the single truth is on the node; the localStorage path is no longer written.
      // Compare with the node copy first: if content is unchanged, do not persist — opening a file node should not write the store for no reason.
      const payload = annotationsToNode(annotations)
      const payloadJson = JSON.stringify(payload)
      // Same local array + same JSON: can only be the just-written node flowing back, do not write a second time
      if (lastWrittenListRef.current === annotations && payloadJson === lastWrittenJsonRef.current) return
      const onNode = annotationsToNode(annotationsFromNode(nodeAnnotations))
      if (payloadJson === JSON.stringify(onNode)) return
      // This version has already been written back: when the node flows back the same copy, no need to pull it back and reset local state again
      lastWrittenListRef.current = annotations
      lastWrittenJsonRef.current = payloadJson
      lastNodeJsonRef.current = JSON.stringify(annotationsFromNode(payload))
      if (updateNodeRef.current) {
        // The written snapshot is now the new baseline: a later external deletion of one of
        // these ids must be accepted instead of being mistaken for an unwritten local mark.
        knownNodeIdsRef.current = new Set(
          payload.map((a) => a.id).filter((id): id is string => typeof id === 'string' && id.length > 0),
        )
        updateNodeRef.current({ annotations: payload })
      }
    } else {
      savePdfAnnotations(path, annotations)
    }
  }, [hydratedPath, path, annotations, fileNodeId, nodeAnnotations])

  /** One page's text layer recognized: merge into the local cache first, then write the whole copy back to the node (staged in localStorage when unbound) */
  const writeOcrPage = useCallback(
    (pageNum: number, page: FileOcrPage) => {
      const base = ocrCacheRef.current
      const current = base.pages[String(pageNum)]
      // Do not overwrite if the same page already has a newer result (e.g. an old recognition in flight before clearing the cache)
      if (current && current.createdAt > page.createdAt) return
      const next = withOcrPage(base, pageNum, page)
      ocrCacheRef.current = next
      setOcrCache(next)
      if (!fileNodeId) {
        savePdfOcrCache(path, next)
        return
      }
      updateNodeRef.current?.({ ocrCache: next })
    },
    [fileNodeId, path],
  )

  /** Right-click clear cache: clear local, localStorage, and node together, otherwise the next open hits the old cache again */
  const clearNodeOcrCache = useCallback(() => {
    const clearedAt = Date.now()
    clearedAtRef.current = clearedAt
    const empty = emptyOcrCache()
    ocrCacheRef.current = empty
    setOcrCache(empty)
    clearPdfOcrCache(path)
    if (fileNodeId) updateNodeRef.current?.({ ocrCache: empty })
  }, [fileNodeId, path])

  /** Shared by right-click "create node" and unbound marks: returns the new node (null on failure / cancel) */
  const createNode = useCallback(
    async (seed?: PdfNodeSeed) => {
      if (!onCreateNode) {
        onToast?.(t('A node cannot be created on this page yet'))
        return null
      }
      try {
        return (await onCreateNode(path, title, seed)) ?? null
      } catch {
        return null
      }
    },
    [onCreateNode, onToast, path, title],
  )

  /** "Edit" in annotation stats: change the body only; rect / page number / source text stay put */
  const updateAnnotationBody = useCallback(
    (id: string, body: string) => {
      setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, note: body } : a)))
      onToast?.(t('Annotation updated'))
    },
    [onToast],
  )

  const deleteAnnotation = useCallback(
    (id: string) => {
      setAnnotations((prev) => prev.filter((a) => a.id !== id))
      onToast?.(t('This entry was deleted'))
    },
    [onToast],
  )

  const nodeAnnotView = useMemo(() => annotationsToNode(annotations), [annotations])

  return {
    annotations,
    setAnnotations,
    nodeAnnotView,
    ocrCache,
    writeOcrPage,
    clearNodeOcrCache,
    createNode,
    updateAnnotationBody,
    deleteAnnotation,
  }
}
