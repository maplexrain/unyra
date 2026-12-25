/**
 * Alignment target for `moji:learn` links: on click-to-create it lands in the node universe
 * before the explanation can start.
 *
 * Implementation lives in `alignConceptInStore` in `learn/v4/storeOps`: the UI only shapes the
 * result into what legacy callers expect and no longer touches any split-pool fields.
 *
 * Two host levels: the link's `at` takes priority; if absent, first ask 'did the parent route
 * declare this concept' (see resolveDeclaredHost); if neither hits, fall back to the document
 * open at click time.
 */
import type { LearnStore } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { getNode, getNodesByGoal, getParent } from '../../../learn/v4/selectors'
import { normalizeKey } from '../../../learn/v4/view'
import { alignConceptInStore } from '../../../learn/v4/storeOps'
import { learnLinksInMarkdown } from '../../../lib/nodeLink'
import { t } from '../../../i18n'

export interface LearnAlignResult {
  store: LearnStore
  nodeId: string
  createdDoc: boolean
  entryTitle: string
}

export interface LearnHostResolution {
  /** Host that actually carries the new document; falls back to the current document when at is not found */
  hostId: string
  /** Keep the original value when at is set but did not land on a doc; callers use it to prompt and have the Agent write it accurately next time */
  atMissed: string | null
}

/**
 * Resolve the host specified by `unyra:learn?at=<node title>`.
 *
 * `at` is the node title the AI declares in the body, not an id. The old implementation read it
 * from `data.key`, but in v4 the display key is computed by `viewOf` at the top of KnowledgeNode
 * and does not exist on NodeRecord; every at would silently fail and attach to the current
 * document. Here we match by normalized title (including the migration-period legacyKey)
 * directly; only a doc can be a host (a concept doc must hang under another doc).
 */
export function resolveLearnHost(store: LearnStore, parentId: string, at?: string): LearnHostResolution {
  const parent = getNode(store, parentId)
  const fallback = parentId
  const wanted = at?.trim()
  if (!parent || !wanted) return { hostId: fallback, atMissed: null }

  const normalized = normalizeKey(wanted)
  // getNodesByGoal returns NodeRecord; key exists only at the top of the viewOf-generated KnowledgeNode.
  // here we match by normalized title (and the legacyKey kept for migration) directly, avoiding reading the wrong layer again.
  const found = getNodesByGoal(store, parent.goalId).find(
    (n) => n.legacyKey === normalized || normalizeKey(n.legacyKey ?? n.title) === normalized || n.id === wanted,
  )
  if (!found || found.kind !== 'doc') return { hostId: fallback, atMissed: wanted }
  return { hostId: found.id, atMissed: null }
}

/**
 * When the link has no `at`, first ask 'did the parent route declare this concept'.
 *
 * A study-route document writes chapters as learn entries; that chapter is this concept's home
 * in the knowledge tree. The 'next stop' inside a chapter doc's body is often just a passing
 * mention and does not repeat an at. So mentioning 'continuity' in 'limits' lands back in the
 * 'advanced mathematics' level's chapter list, rather than opening another home under
 * 'limits' (the same concept has only one home across the goal, per the prompt rule).
 *
 * Search only upward along ancestors, not the whole goal: same-named concepts across branches
 * are still pointed to by at, so a click does not move the node to another branch. Start from
 * the nearest parent document and return on the first hit.
 */
export function resolveDeclaredHost(store: LearnStore, parentId: string, term: string): string | null {
  const wanted = normalizeKey(term)
  if (!wanted) return null
  const seen = new Set<string>([parentId])
  let cur: string | null = parentId
  while (cur) {
    const up = getParent(store, cur)
    if (!up || seen.has(up.id)) break
    seen.add(up.id)
    if (up.kind === 'doc') {
      const text = (up as NodeRecord<'doc'>).data.teaching ?? ''
      if (learnLinksInMarkdown(text).some((e) => normalizeKey(e.term) === wanted)) return up.id
    }
    cur = up.id
  }
  return null
}

export function alignLearnToHostDoc(
  store: LearnStore,
  hostId: string,
  term: string,
  hint?: string,
): LearnAlignResult | { error: string } {
  const host = getNode(store, hostId)
  if (!host) return { error: t('Host document does not exist') }
  const res = alignConceptInStore(store, hostId, term, hint)
  if (!res.ok) return { error: res.error }
  return {
    store: res.store,
    nodeId: res.nodeId,
    createdDoc: res.createdDoc,
    entryTitle: res.entryTitle,
  }
}
