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
import { needleForDoc, locateNeedle } from '../../../lib/docDom'
import {
  setLocalFileHandler,
  setMarkdownPathHandler,
  setNodeLinkHandler,
  setSuperLinkHandler,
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

/** Register jumps for node / super-doc / markdown file links. No return value: registration takes effect immediately; cleanup follows the effect on unmount. */
export function useLinkHandlers({ getLatest, openTab, onToast }: LinkHandlersDeps) {
  /**
   * Register the click jump for node links (unyra:nodes/id): open that node's tab.
   *
   * The trailing locator (#L12 / #L12-L20 / @selected text, see parseNodeHref in lib/nodeLink):
   * 'open that document and scroll to that line, selecting that segment'. The located text is
   * computed from the **source** (line numbers refer to the source); after the tab opens it goes
   * to locateNeedle — it retries on its own because rendering completes one beat after the tab
   * swap. fallbackRatio covers cases where lines do not flatten to text (tables, code blocks); it
   * scrolls by position then.
   */
  useEffect(() => {
    setNodeLinkHandler(({ nodeId, line, endLine, select }) => {
      const s = getLatest()
      const node = getNode(s, nodeId)
      if (!node) {
        onToast(t('The node behind this link no longer exists'))
        return
      }
      const ref = tabRefForNode(s, node)
      if (!ref) {
        onToast(t('The linked node has no directly openable tab'))
        return
      }
      const content = node.kind === 'doc' ? (node as NodeRecord<'doc'>).data.teaching : ''
      const jump =
        content && (line !== undefined || endLine !== undefined || select)
          ? needleForDoc(content, { line, endLine, select })
          : null
      openTab(ref)
      if (jump && (jump.needle || jump.fallbackRatio !== undefined)) {
        void locateNeedle(jump.needle ?? '', jump.fallbackRatio)
      }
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
        const nodeId = parsed.rest.replace(/\.json$/i, '')
        const node = nodeId ? getNode(s, nodeId) : undefined
        if (!node) {
          onToast(t('The node behind this link no longer exists'))
          return
        }
        const ref = tabRefForNode(s, node)
        if (!ref) {
          onToast(t('The linked node has no directly openable tab'))
          return
        }
        openTab(ref)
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
