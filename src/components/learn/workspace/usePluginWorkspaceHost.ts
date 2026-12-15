/**
 * Plugin workspace bridge: pulls the focused document snapshot and tab open/close events out of
 * LearnWorkspace.
 *
 * Both only depend on 'the current focused slot' and 'all tabs'; extracted into a hook so the
 * main component keeps a one-line call. LearnWorkspace is already on the size ledger, so plugin
 * details must not pile onto it.
 */
import { useEffect, useRef } from 'react'
import { setPluginDocHost } from '../../../lib/pluginDocs'
import { emitPluginEvent } from '../../../lib/pluginEvents'
import type { KnowledgeNode, LearnTab } from '../../../learn/types'
import type { Drafts } from '../../../learn/drafts'
import type { DocSource } from '../NodeNote'

interface PluginWorkspaceHostArgs {
  tabs: LearnTab[]
  activeTab: LearnTab | null
  docNode: KnowledgeNode | null
  docSource: DocSource | null
  docTitle: string
  unsavedIds: Set<string>
  drafts: Drafts
  editDocSource(tabId: string, content: string): void
}

export function usePluginWorkspaceHost(args: PluginWorkspaceHostArgs): void {
  const { tabs, activeTab, docNode, docSource, docTitle, unsavedIds, drafts, editDocSource } = args

  // tab:open / tab:close in plugin read-only events are emitted only at the workspace tab level;
  // settings pages / plugin pages are not document tabs and are not mixed into this event stream.
  const pluginTabsRef = useRef(new Map<string, string>())
  useEffect(() => {
    const prev = pluginTabsRef.current
    const next = new Map(tabs.map((tab) => [tab.id, tab.ref.kind]))
    for (const [id, kind] of next) {
      if (!prev.has(id)) emitPluginEvent('tab:open', { tabId: id, kind })
    }
    for (const [id, kind] of prev) {
      if (!next.has(id)) emitPluginEvent('tab:close', { tabId: id, kind })
    }
    pluginTabsRef.current = next
  }, [tabs])

  // The doc bridge only exposes 'node documents': local files / super docs / test papers / outlines each have their own persistence and draft rules.
  useEffect(() => {
    if (!activeTab || !docNode || !docSource) {
      setPluginDocHost(null)
      return
    }
    const tabId = activeTab.id
    const snapshot = {
      tabId,
      nodeId: docNode.id,
      title: docTitle,
      kind: docSource.kind,
      ...(docSource.note ? { note: docSource.note } : {}),
      content: docSource.content,
      dirty: unsavedIds.has(tabId),
      canInsert: true,
    }
    return setPluginDocHost({
      active: () => ({ ...snapshot }),
      insert(text, position) {
        const base = drafts[tabId] ?? docSource.content
        const block = position === 'start' ? `${text}\n${base}` : `${base}${base.endsWith('\n') ? '' : '\n'}${text}`
        editDocSource(tabId, block)
        return true
      },
    })
  }, [activeTab, docNode, docSource, docTitle, unsavedIds, drafts, editDocSource])
}
