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
import { setNodeLinkHandler, setSuperLinkHandler, setMarkdownPathHandler } from '../../../lib/nodeLink'
import { resolveLocalPath } from '../../../lib/localFiles'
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
        onToast(t('链接指向的节点已不存在'))
        return
      }
      const ref = tabRefForNode(s, node)
      if (!ref) {
        onToast(t('链接指向的节点没有可直接打开的页签'))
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
        onToast(t('链接要落在某个知识点上，先打开一个节点'))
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
        onToast(t('没有叫「{0}」的超级文档', name))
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
      onToast(t('没有找到「{0}」这份 Markdown 文件', name))
    })
    return () => setMarkdownPathHandler(null)
  }, [getLatest, openTab, onToast])
}
