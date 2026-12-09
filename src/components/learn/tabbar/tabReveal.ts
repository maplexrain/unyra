import type { LearnStore, LearnTab } from '../../../learn/types'
import { wsRelOfTab } from '../../../learn/workspace'

/**
 * 页签右键「在资源管理器中打开」的落点。
 *
 * 只有**背后真有一份独立文件**的页签才有落点：
 * - `local`：拖进窗口 / 从系统里打开的绝对路径文件；
 * - `ws`：工作区里的文件，路径要现推（节点目录改名后也跟着变）。
 *
 * 教学文档、课堂、笔记、试卷、网页、设置这些页签是应用里的派生页面，磁盘上
 * 没有「这一枚页签对应的那一份文件」，所以一律返回 null——菜单项也就不出现。
 */
export type TabRevealTarget =
  | { kind: 'local'; path: string }
  | { kind: 'ws'; rel: string }

export function tabRevealTarget(
  tab: Pick<LearnTab, 'ref'> | null | undefined,
  store?: LearnStore,
): TabRevealTarget | null {
  if (!tab) return null
  if (tab.ref.kind === 'local') {
    const path = tab.ref.path.trim()
    return path ? { kind: 'local', path } : null
  }
  if (tab.ref.kind === 'ws' && store) {
    const rel = wsRelOfTab(store, tab.ref)
    return rel ? { kind: 'ws', rel } : null
  }
  return null
}
