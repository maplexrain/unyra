/*
 * This file owns click jumps for custom protocols in the document body — unyra:nodes (the node's
 * tab), unyra:super (super doc), and relative-path markdown files.
 *
 * The renderer does not know the store or tabs; on link click it only hands back the parse result,
 * and this layer turns the result into 'which tab to open, where to scroll, what to say when not
 * found'. Handlers are registered by effect and unregistered on unmount (see the module-level
 * single slot in lib/nodeLink); they re-register when the host's callbacks change.
 */

import { useEffect } from 'react'
import type { LearnStore, TabRef } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { getAllNodes, getChildren, getNode, getNodeOfKind, getParent } from '../../../learn/v4/selectors'
import { focusedTab } from '../../../learn/groups'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { tabRefForNode } from '../../../learn/nodeTab'
import { resolveNodePathStrict } from '../../../learn/paths'
import { needleForDoc, locateNeedle } from '../../../lib/docDom'
import {
  setLocalFileHandler,
  setMarkdownPathHandler,
  setNodeLinkHandler,
  setSuperLinkHandler,
  type NodeJump,
} from '../../../lib/nodeLink'
import { setAliasLinkHandler } from '../../../lib/aliasLink'
import { parseAlias, resolveAliasUserRel } from '../../../learn/pathAliases'
import { userAbsPath } from '../../../lib/storage'
import { fileNodeForLocalPath } from '../../../learn/fileNodeCopy'
import { resolveLocalPath } from '../../../lib/localFiles'
import { fileNameOf } from '../../../learn/tabs'
import { t } from '../../../i18n'

/** Host capabilities needed by the link jump (openTab is the document area's single entry for 'what to look at now'). */
export interface LinkHandlersDeps {
  getLatest: () => LearnStore
  openTab: (ref: TabRef) => void
  onToast: (msg: string) => void
}

/**
 * The goal a link path is read in: the goal of the document being read, falling back to the
 * active node / goal. A title path only means something inside one goal (titles are unique per
 * goal, not across goals), while a raw node id is global — so the scope matters only for titles.
 */
function linkGoalId(store: LearnStore): string {
  const ref = focusedTab(store.docArea)?.ref
  // Tab shapes differ (local / web tabs carry a goal, node tabs carry the node); both narrow fine.
  const direct = ref && 'goalId' in ref ? ref.goalId : undefined
  const owner = ref && 'nodeId' in ref ? getNode(store, ref.nodeId)?.goalId : undefined
  return direct ?? owner ?? getNode(store, store.activeNodeId)?.goalId ?? store.activeGoalId ?? ''
}

/**
 * Resolve a link path to a node id.
 *
 * One segment: an id first (the only spelling older docs use), then a title in the open goal —
 * so `unyra:nodes/极限` links by name without carrying a uuid. Several segments: a strict child
 * walk (see resolveNodePathStrict) — `A/B` claims "B hangs under A", and when that chain does
 * not hold the link is dead rather than redirected to whatever node happens to share the title.
 */
function resolveLinkNode(
  store: LearnStore,
  segments: readonly string[],
): { id: string } | { toast: string } {
  const segs = segments.map((x) => x.trim()).filter(Boolean)
  if (!segs.length) return { toast: t('This link has no target to open') }
  const goalId = linkGoalId(store)
  if (segs.length === 1) {
    const byId = getNode(store, segs[0])
    if (byId) return { id: byId.id }
  }
  const r = resolveNodePathStrict(store, goalId, segs)
  if (r.ok) return { id: r.node.id }
  // A single id-shaped miss keeps the old wording (the node was deleted); a path says where it broke.
  if (segs.length === 1) return { toast: t('The node behind this link no longer exists') }
  return { toast: t('No node at "{0}"', segs.join('/')) }
}

/**
 * Open the node a link path addresses (shared by `unyra:nodes/…` links and `@docs/…` aliases, so
 * the two spellings cannot drift apart).
 *
 * The trailing locator (#L12 / #L12-L20 / @selected text, see parseNodePathHref in lib/nodeLink):
 * 'open that document and scroll to that line, selecting that segment'. The located text is
 * computed from the **source** (line numbers refer to the source); after the tab opens it goes
 * to locateNeedle — it retries on its own because rendering completes one beat after the tab
 * swap. fallbackRatio covers cases where lines do not flatten to text (tables, code blocks); it
 * scrolls by position then.
 */
function openNodeRef(deps: LinkHandlersDeps, segments: readonly string[], jump?: NodeJump): void {
  const s = deps.getLatest()
  const resolved = resolveLinkNode(s, segments)
  if ('toast' in resolved) {
    deps.onToast(resolved.toast)
    return
  }
  const node = getNode(s, resolved.id)
  if (!node) {
    deps.onToast(t('The node behind this link no longer exists'))
    return
  }
  const ref = tabRefForNode(s, node)
  if (!ref) {
    deps.onToast(t('The linked node has no directly openable tab'))
    return
  }
  const { line, endLine, select } = jump ?? {}
  const content = node.kind === 'doc' ? (node as NodeRecord<'doc'>).data.teaching : ''
  const spot =
    content && (line !== undefined || endLine !== undefined || select)
      ? needleForDoc(content, { line, endLine, select })
      : null
  deps.openTab(ref)
  if (spot && (spot.needle || spot.fallbackRatio !== undefined)) {
    void locateNeedle(spot.needle ?? '', spot.fallbackRatio)
  }
}

/** Register jumps for node / super-doc / markdown file links. No return value: registration takes effect immediately; cleanup follows the effect on unmount. */
export function useLinkHandlers({ getLatest, openTab, onToast }: LinkHandlersDeps) {
  /** Register the click jump for node links (`unyra:nodes/<id|title path>`): open that node's tab. */
  useEffect(() => {
    setNodeLinkHandler(({ segments, ...jump }) => {
      openNodeRef({ getLatest, openTab, onToast }, segments, jump)
    })
    return () => setNodeLinkHandler(null)
  }, [getLatest, openTab, onToast])

  /**
   * Register the click jump for super-doc links (unyra:super/…).
   *
   * Two sources share this handler: links in study doc / note rendering (intercepted by
   * MarkdownView), and links inside the super-doc iframe (intercepted by BRIDGE, forwarded back via
   * onSuperLink). A link without a nodeId means 'the node this super doc sits on' — the most common
   * use of super-doc links is cross-referencing between experiments; naming a nonexistent doc gets
   * a clear message, not an empty tab.
   */
  useEffect(() => {
    setSuperLinkHandler(({ nodeId, name }) => {
      const s = getLatest()
      const cur = focusedTab(s.docArea)?.ref
      /*
              No nodeId means 'the node this super doc sits on' — note it is the **host document**, not the
              super doc itself: in the file+viewer form the node is the body itself, so using it as owner to
              find siblings never works (its children contain no super doc), so go up one level.
            */
      const curSuper = cur?.kind === 'super' ? getNode(s, cur.nodeId) : undefined
      const curHost = curSuper ? getParent(s, curSuper.id) : undefined
      const owner = nodeId ?? curHost?.id ?? (cur?.kind === 'super' ? cur.nodeId : s.activeNodeId)
      if (!owner) {
        onToast(t('This link needs a knowledge node — open one first'))
        return
      }
      // New links look up by nodeId first; old links carry 'host + name', and fall back to super-doc files in the same goal.
      const byId =
        (nodeId ? getNodeOfKind(s, nodeId, 'superdoc') : undefined) ??
        (nodeId
          ? getNodeOfKind(s, nodeId, 'file')?.data.viewer === 'superdoc'
            ? getNode(s, nodeId)
            : undefined
          : undefined)
      const byName = byId
        ? undefined
        : getChildren(s, owner, 'superdoc').find((sd) => sd.title === name) ??
          getChildren(s, owner, 'file').find(
            (f) => f.data.viewer === 'superdoc' && f.title === name,
          )
      const superId = byId?.id ?? byName?.id
      if (!superId) {
        onToast(t('No super doc named "{0}"', name))
        return
      }
      openTab({ kind: 'super', nodeId: superId })
    })
    return () => setSuperLinkHandler(null)
  }, [getLatest, openTab, onToast])

  /**
   * Register relative-path markdown file links (`[docs/README.md](docs/README.md)`).
   *
   * Two sources:
   * - **external files** (current tab is a local file): resolve the path relative to **its
   *   directory**, open a local-file tab — this is how repo READMEs reference each other;
   * - **internal docs** (node study doc / note): there is no 'current directory', so match a
   *   same-name note by filename; if no match, say so plainly — pretending it opens and ending up
   *   empty is the worst outcome.
   */
  /**
   * Register the click jump for local file links (`[x](C:/…/a.jpg)` rendered as `unyra:file/…`).
   * Opens the file in a local tab; the local viewer routes images / audio / video to its media
   * preview by extension, text and docs to their own viewers.
   */
  useEffect(() => {
    setLocalFileHandler((path) => {
      openTab({ kind: 'local', path, title: fileNameOf(path) })
    })
    return () => setLocalFileHandler(null)
  }, [openTab])

  /**
   * Path-alias links (`[handout](@files/…/notes.pdf)`, `[paper](@docs/<nodeId>)`).
   *
   * The renderer cannot resolve these (it is pure and cached by source: the alias is relative to
   * *the goal that is open*), so the click lands here with the raw alias. `@docs/…` opens the
   * node's own tab; `@files/…` / `@goal/…` resolve to a disk path and open the local tab — with
   * the owning file node attached when one exists, so PDF annotations and the viewer still work.
   */
  useEffect(() => {
    setAliasLinkHandler((alias) => {
      const s = getLatest()
      const parsed = parseAlias(alias)
      if (!parsed || !parsed.rest) {
        onToast(t('This link has no target to open'))
        return
      }
      if (parsed.alias === 'docs') {
        /*
         * `@docs/A/B` takes the same title path as `unyra:nodes/A/B`, resolved by the same
         * function — the two spellings are one feature, so they must not drift. A legacy
         * trailing `.json` is dropped first (older prompts wrote `@docs/<id>.json`).
         */
        const rest = parsed.rest.replace(/\.json$/i, '')
        openNodeRef({ getLatest, openTab, onToast }, rest.split('/'))
        return
      }
      const rel = resolveAliasUserRel(alias, { goalId: s.activeGoalId })
      const abs = rel ? userAbsPath(rel) : null
      if (!abs) {
        onToast(t('This link points at a goal file, but no goal is open'))
        return
      }
      const file = fileNodeForLocalPath(s, abs)
      openTab(
        file
          ? { kind: 'local', path: abs, title: file.title, fileNodeId: file.id, goalId: file.goalId }
          : { kind: 'local', path: abs, title: fileNameOf(abs) },
      )
    })
    return () => setAliasLinkHandler(null)
  }, [getLatest, openTab, onToast])

  useEffect(() => {
    setMarkdownPathHandler((raw) => {
      const s = getLatest()
      const cur = focusedTab(s.docArea)?.ref
      if (cur?.kind === 'local') {
        openTab({ kind: 'local', path: resolveLocalPath(cur.path, raw) })
        return
      }
      const name = raw.split(/[\\/]/).pop()?.trim() ?? ''
      const hit = getAllNodes(s).find((n) => n.kind === 'file' && n.title === name)
      const file = hit ? getNodeOfKind(s, hit.id, 'file') : undefined
      if (file) {
        const path = localPathOfFileNode(s, file)
        if (path) {
          openTab({ kind: 'local', path, title: file.title, fileNodeId: file.id, goalId: file.goalId })
          return
        }
      }
      onToast(t('Could not find the Markdown file "{0}"', name))
    })
    return () => setMarkdownPathHandler(null)
  }, [getLatest, openTab, onToast])
}
