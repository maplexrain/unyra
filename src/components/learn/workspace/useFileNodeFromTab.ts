/**
 * The full "turn the current file tab into a node" action:
 *
 * 1. Copy the original file into the current goal's `files/` (see hash dedup in learn/v4/fileOps);
 * 2. Create a file card referencing the **copy** on the graph, carrying along the annotations /
 *    OCR cache accumulated while unbound;
 * 3. Close the original browsing tab and open the file node's own tab (`ref.fileNodeId` points
 *    back to the node).
 *
 * The copy is async, so the entry returns a Promise; the tab context menu, PDF context menu, and
 * the "create node while unbound" marker gate all wait on this result. Once created it does not
 * rush to pop the graph overlay — the user wants to keep reading this file.
 */
import { useCallback } from 'react'
import type { Annotation, LearnStore, TabRef } from '../../../learn/types'
import type { FileOcrCache } from '../../../learn/v4/model'
import type { NodeRecord } from '../../../learn/v4/types'
import { makeFileNodeFromPath } from '../../../learn/fileNode'
import { ensureFileNodeCopy, localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { fileNameOf } from '../../../learn/tabs'
import { uploadGoalFileWithHash } from '../../../learn/v4/fileOps'
import { updateFileNode } from '../../../learn/v4/view'
import { annotationsOfNode } from '../../../learn/knowledgeAnnotations'
import { readLocalFileBytes } from '../../../lib/localFiles'
import { loadLocalDocAnnotations, saveLocalDocAnnotations } from '../localDocAnnotations'
import { mergeOcrCaches } from '../pdf/pdfOcrCache'
import { requestStructFocus } from './structFocusStore'
import { t } from '../../../i18n'

export interface FileNodeSeed {
  annotations?: Annotation[]
  ocrCache?: FileOcrCache
}

export interface FileNodeContext {
  tabId?: string
  groupId?: string
}

export interface FileNodeReady {
  nodeId: string
  goalId: string
  /** Absolute on-disk path of the copy (falls back to a "relative to current user" path when the data root is unavailable; PdfDocView can still read it) */
  absPath: string
  title: string
  created: boolean
}

export interface FileNodeDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  openTab: (ref: TabRef) => void
  closeTab: (
    groupId: string,
    tabId: string,
    target: 'self' | 'others' | 'right' | 'all',
    opts?: { confirm?: boolean; skipDirty?: boolean },
  ) => void
  /**
   * Before copying / closing the old tab, persist this tab's unsaved body to disk first.
   * If copying starts without persisting, what lands in the node is only the old on-disk version,
   * and the draft is lost with the old tab.
   */
  saveTabDraft: (tabId: string) => Promise<{ ok: boolean; error?: string }>
}

const normalizePath = (p: string): string => p.trim().replace(/\\/g, '/').toLowerCase()

function existingNodeOf(store: LearnStore, goalId: string, path: string): NodeRecord<'file'> | undefined {
  const key = normalizePath(path)
  return Object.values(store.nodes).find((n) => {
    if (n.kind !== 'file' || n.goalId !== goalId) return false
    const data = (n as NodeRecord<'file'>).data
    if (data.fileKind !== 'local') return false
    return (!!data.sourcePath && normalizePath(data.sourcePath) === key) || normalizePath(data.url) === key
  }) as NodeRecord<'file'> | undefined
}

/** File node URL (`@files/{name}`, legacy aliases canonicalized) → openable on-disk path */
function absOfNode(store: LearnStore, node: NodeRecord<'file'>): string {
  return localPathOfFileNode(store, node) ?? node.data.url
}

const annotationKey = (a: Annotation): string =>
  a.id ?? `${a.term}\u0000${a.pageNum ?? 0}\u0000${a.body ?? ''}`

/**
 * Merge the "annotations / OCR accumulated while unbound" into an existing card when reusing it.
 *
 * Previously reuse opened the old card and ignored the seed entirely: the user recognized a pile
 * of pages on the original file outside, clicked "generate node", and saw the old card's empty
 * cache — the symptom was "the cache vanished for no reason".
 */
function mergeSeedIntoNode(
  store: LearnStore,
  node: NodeRecord<'file'>,
  seed: FileNodeSeed | undefined,
): { store: LearnStore; node: NodeRecord<'file'> } {
  if (!seed) return { store, node }
  const patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache } = {}
  if (seed.annotations?.length) {
    const byKey = new Map<string, Annotation>()
    for (const a of annotationsOfNode(store, node.id)) byKey.set(annotationKey(a), a)
    // The seed is the latest copy from this viewing session: replace by identity directly
    for (const a of seed.annotations) byKey.set(annotationKey(a), a)
    patch.annotations = Array.from(byKey.values())
  }
  if (seed.ocrCache && Object.keys(seed.ocrCache.pages).length) {
    patch.ocrCache = mergeOcrCaches(node.data.ocrCache, seed.ocrCache)
  }
  if (patch.annotations === undefined && patch.ocrCache === undefined) return { store, node }
  const r = updateFileNode(store, node.id, patch)
  if ('error' in r) return { store, node }
  const next = r.store.nodes[node.id]
  if (!next || next.kind !== 'file') return { store, node }
  return { store: r.store, node: next as NodeRecord<'file'> }
}

export function useFileNodeFromTab({ getLatest, set, onToast, openTab, closeTab, saveTabDraft }: FileNodeDeps) {
  return useCallback(
    async (
      path: string,
      title: string,
      seed?: FileNodeSeed,
      ctx?: FileNodeContext,
    ): Promise<FileNodeReady | null> => {
      /*
       * Write the unsaved body back to disk first.
       *
       * "Put into the node universe" = copy the original file to the goal directory + close the
       * original tab; the copy reads from disk while the draft is still only in the staging area.
       * Previously this copied and closed the tab directly, and a half-typed, unsaved body in the
       * file preview was lost along with it (user-reported "selection caused written data loss").
       * If it cannot be saved, stop here and keep the original tab as-is.
       */
      if (ctx?.tabId) {
        const flushed = await saveTabDraft(ctx.tabId)
        if (!flushed.ok) {
          onToast(flushed.error ?? t('Save this file before adding it to the node universe'))
          return null
        }
      }
      const before = getLatest()
      /*
       * Markers / glosses accumulated in localStorage while unbound must move into the node too:
       * after switching to the node tab the path changes, and the copy keyed by the old path can
       * no longer be read.
       */
      const localAnnotations = loadLocalDocAnnotations(path)
      const seedWithLocal: FileNodeSeed | undefined = seed?.annotations?.length
        ? seed
        : localAnnotations.length
          ? { ...seed, annotations: localAnnotations }
          : seed
      const goalId = before.activeGoalId
      if (!goalId) {
        onToast(t('Create a learning goal first — the node universe needs one'))
        return null
      }

      // A card was already created for the same source file: do not copy again; swap the original
      // tab for the node tab directly. If the card's `files/{name}` is missing on disk (older
      // version never copied / copied to the old docs path), self-heal first.
      const reuse = async (base: LearnStore, node: NodeRecord<'file'>): Promise<FileNodeReady | null> => {
        // Merge the annotations / OCR accumulated in this viewing session into the old card first: reuse must not drop the seed
        const merged = mergeSeedIntoNode(base, node, seedWithLocal)
        if (merged.store !== base) set(merged.store)
        if (localAnnotations.length && merged.store !== base) saveLocalDocAnnotations(path, [])
        const copy = await ensureFileNodeCopy(merged.store, merged.node)
        if ('error' in copy) {
          onToast(copy.error)
          return null
        }
        if (copy.store !== merged.store) set(copy.store)
        if (ctx?.tabId && ctx.groupId) closeTab(ctx.groupId, ctx.tabId, 'self', { confirm: false })
        openTab({
          kind: 'local',
          path: copy.absPath,
          title: merged.node.title || title,
          fileNodeId: merged.node.id,
          goalId: merged.node.goalId,
        })
        onToast(t('This file is already node "{0}"', merged.node.title || title))
        requestStructFocus(merged.node.goalId, merged.node.id)
        return {
          nodeId: merged.node.id,
          goalId: merged.node.goalId,
          absPath: copy.absPath,
          title: merged.node.title || title,
          created: false,
        }
      }

      const existing = existingNodeOf(before, goalId, path)
      if (existing) return reuse(before, existing)

      const bytes = await readLocalFileBytes(path)
      if (!bytes.ok) {
        onToast(bytes.error ?? t('Cannot read this file'))
        return null
      }
      const uploaded = await uploadGoalFileWithHash(before, goalId, {
        name: fileNameOf(path) || title,
        data: bytes.bytes,
        mimeType: bytes.mime,
      })
      if ('error' in uploaded) {
        onToast(t('Failed to copy to goal files directory: {0}', uploaded.error))
        return null
      }

      // The copy is async: the store may have other changes meanwhile, so the card must be built
      // on the **latest** copy; also re-check for name collisions to avoid two concurrent context
      // menus each creating a card.
      const latest = getLatest()
      const raced = existingNodeOf(latest, goalId, path)
      if (raced) return reuse(latest, raced)

      const made = makeFileNodeFromPath(latest, {
        path,
        storedUrl: uploaded.url,
        title,
        goalId,
        annotations: seedWithLocal?.annotations,
        ocrCache: seedWithLocal?.ocrCache,
      })
      if (!made.ok) {
        onToast(t(made.error))
        return null
      }
      set(made.store)
      if (localAnnotations.length) saveLocalDocAnnotations(path, [])
      const name = made.store.nodes[made.nodeId]?.title ?? title
      const node = made.store.nodes[made.nodeId] as NodeRecord<'file'>
      const absPath = absOfNode(made.store, node)

      // Close the original browsing tab before opening the node tab: the two must not sit on the tab bar together
      if (ctx?.tabId && ctx.groupId) closeTab(ctx.groupId, ctx.tabId, 'self', { confirm: false })
      openTab({ kind: 'local', path: absPath, title: name, fileNodeId: made.nodeId, goalId })
      onToast(
        made.created
          ? t('Copied to goal files directory and added "{0}" to the node universe', name)
          : t('This file is already node "{0}"', name),
      )
      requestStructFocus(made.goalId, made.nodeId)
      return { nodeId: made.nodeId, goalId: made.goalId, absPath, title: name, created: made.created }
    },
    [getLatest, set, onToast, openTab, closeTab],
  )
}
