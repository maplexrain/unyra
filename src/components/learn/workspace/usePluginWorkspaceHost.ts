/**
 * 插件工作区桥：把焦点文档快照与页签开关事件从 LearnWorkspace 抽出来。
 *
 * 这两件事都只依赖「当前焦点格」与「全部页签」，抽成 hook 后主组件只留一行调用；
 * LearnWorkspace 已在体积台账上，不能再往它身上堆插件细节。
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

  // 插件只读事件里的 tab:open / tab:close 只在工作区页签层面发；
  // 设置页 / 插件页不是文档页签，不混进这条事件流。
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

  // 文档桥只暴露「节点文档」：本地文件 / 超级文档 / 试卷 / 大纲各有自己的落盘与暂存规则。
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
