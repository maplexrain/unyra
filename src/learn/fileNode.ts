/**
 * 'Turn this external file into a node': a local-file tab on the page -> a **file
 * card** in the topology graph.
 *
 * The node references the **copy in the goal's files directory**, not the original
 * file on the user's disk:
 * - `data.url` looks like `@files/{filename}` (same convention as existing file nodes);
 * - `data.sourcePath` records the original file path, used only for 'clicking the same
 *   file twice does not make two cards';
 * - the node carries PDF-reading annotations / ocrCache, not lost when the original
 *   file is deleted.
 *
 * Copying happens on the caller side (useFileNodeFromTab): the pure function does not
 * touch disk.
 */
import type { Annotation, LearnStore } from './types'
import type { FileOcrCache } from './v4/model'
import { createNodeInStore } from './v4/storeOps'
import type { NodeRecord } from './v4/types'
import { fileNameOf } from './tabs'
import { canonicalFileUrl } from './pathAliases'
import { replaceNodeAnnotations } from './knowledgeAnnotations'

export interface FileNodeRequest {
  /** Original file path (absolute or relative to the user directory): used only for de-dup and fallback title */
  path: string
  /** In-node address already copied into the goal file area (`@files/{filename}`) */
  storedUrl: string
  /** Card name; falls back to the filename */
  title?: string
  /** Owning goal (falls back to activeGoalId); if the user switches goals during copying, the card must not be attached to the wrong one */
  goalId?: string
  /** On card creation, migrate the PDF annotations / OCR cache accumulated while unbound into the node */
  annotations?: Annotation[]
  ocrCache?: FileOcrCache
  /** Creation time (injectable in tests) */
  now?: number
}

export type FileNodeResult =
  | { ok: true; store: LearnStore; nodeId: string; goalId: string; created: boolean }
  | { ok: false; error: string }

const normalizePath = (p: string): string => p.trim().replace(/\\/g, '/').toLowerCase()

export function makeFileNodeFromPath(
  store: LearnStore,
  { path, storedUrl, title, goalId: wantedGoalId, annotations, ocrCache, now }: FileNodeRequest,
): FileNodeResult {
  const source = path.trim()
  const url = storedUrl.trim()
  if (!source) return { ok: false, error: 'This tab has no open file yet' }
  if (!url) return { ok: false, error: 'The file has not been copied into the goal directory yet' }

  const goalId = wantedGoalId ?? store.activeGoalId
  if (!goalId) return { ok: false, error: 'Create a learning goal first, so the node graph has somewhere to live' }
  const goal = store.goals.find((g) => g.id === goalId)
  if (!goal) return { ok: false, error: 'The goal this tab belongs to no longer exists' }

  const sourceKey = normalizePath(source)
  const urlKey = normalizePath(canonicalFileUrl(url))
  const existing = Object.values(store.nodes).find((n) => {
    if (n.kind !== 'file' || n.goalId !== goalId) return false
    const data = (n as NodeRecord<'file'>).data
    if (data.fileKind !== 'local') return false
    return (
      (!!data.sourcePath && normalizePath(data.sourcePath) === sourceKey) ||
      normalizePath(canonicalFileUrl(data.url)) === urlKey
    )
  })
  if (existing) return { ok: true, store, nodeId: existing.id, goalId, created: false }

  const input = {
    kind: 'file' as const,
    goalId,
    title: (title ?? '').trim() || fileNameOf(source) || source,
    ...(goal.rootNodeId ? { parentId: goal.rootNodeId } : {}),
    ...(now ? { createdAt: now, updatedAt: now } : {}),
    data: {
      fileKind: 'local' as const,
      url,
      sourcePath: source,
      ...(ocrCache && Object.keys(ocrCache.pages).length ? { ocrCache } : {}),
    },
  }

  // A non-file/non-doc root node cannot host it: fall back to a free-floating card, at least visible in the topology
  let made = createNodeInStore(store, input)
  if (!made.ok && input.parentId) {
    const { parentId: _drop, ...detached } = input
    made = createNodeInStore(store, detached)
  }
  if (!made.ok) return { ok: false, error: made.error }
  const next = annotations?.length
    ? replaceNodeAnnotations(made.store, made.node.id, annotations)
    : made.store
  return { ok: true, store: next, nodeId: made.node.id, goalId, created: true }
}
