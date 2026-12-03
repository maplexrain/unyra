/**
 * 插件与当前文档之间的桥。
 *
 * LearnWorkspace 是唯一知道「焦点格里是哪份文档」的地方；插件 API 在模块层，
 * 不能直接读 React state。这里沿用 pluginHost 的小注册表模式：工作区挂载时
 * 注册一个只读快照 + 一个「插入并进暂存区」的回调，卸载时清空。
 *
 * `insert` 只改暂存区，不直接落盘；用户仍能在源码视图里看到草稿、按 Ctrl+S
 * 才保存。真正的确认框由插件 API 层弹（见 pluginApiExtras）。
 */
export interface PluginDocSnapshot {
  /** 页签 id，不是节点 id */
  tabId: string
  nodeId: string
  title: string
  /** teach / note / ...（宿主文档类型） */
  kind: string
  note?: string
  content: string
  dirty: boolean
  canInsert: boolean
}

export interface PluginDocHost {
  active(): PluginDocSnapshot | null
  /** 返回是否写进了暂存区；position 只支持 start / end */
  insert(text: string, position: 'start' | 'end'): boolean
}

let docHost: PluginDocHost | null = null

/** 工作区注册文档桥；返回清理函数。 */
export function setPluginDocHost(host: PluginDocHost | null): () => void {
  docHost = host
  return () => {
    if (docHost === host) docHost = null
  }
}

export function pluginDocActive(): PluginDocSnapshot | null {
  return docHost?.active() ?? null
}

export function pluginDocInsert(text: string, position: 'start' | 'end' = 'end'): boolean {
  return docHost?.insert(text, position) ?? false
}
