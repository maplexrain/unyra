/**
 * 副栏形态的**守栏判据**：这一枚页签开出来时，该不该交给副栏（而不是变成全局激活）。
 *
 * 为什么需要它（用户 2026-12-02 报障）：副栏依附在智能体页上（见 workspace/agentPane），
 * 「全局激活离开聊天页 → 副栏收起」这条结构性不变量收在 GroupBodyHost。而「加页签」的
 * 路子远不止页签条上那颗 `+`——交付项、vim `:open`、资源管理器双击、快捷栏、agent 的
 * `ui.point`、插件引导……全都走 useTabOpening 的全局 `openTab`，GroupBodyHost 那层
 * 副栏包装根本看不见。于是新页签成了全局激活、副栏被打回顶栏：
 * 用户看到的就是「加个页签，栏自己跑回顶上了」。
 *
 * 判据（三条，缺一不可）：
 * 1. 这一格的**全局激活正停在聊天页**——没有聊天页，副栏没有依附的对象；
 * 2. 要开的不是设置页（全局页面，本来就该把副栏顶掉）、也不是聊天页自己；
 * 3. 副栏**已经开着**，或者这一枚天生该长在副栏里（单智能体设置页：用户口径「打开智能体
 *    设置页自动切到副栏形态」）。
 *
 * 单独抽成纯函数是为了可测：hook 里那一段只有「还原激活 + 交给副栏」两个副作用。
 */
import { groupOf } from '../../../learn/groups'
import type { DocWorkspace } from '../../../learn/groups'
import type { TabRef } from '../../../learn/types'

export interface PaneOpenTarget {
  /** 副栏挂在哪一格 */
  groupId: string
  /** 这一格的聊天页：开完页签要把全局激活还原回它 */
  chatTabId: string
}

/** 天生该开进副栏的页签：单智能体设置页（用户口径见上） */
export function wantsPaneByKind(ref: TabRef): boolean {
  return ref.kind === 'agentProfile'
}

export function paneOpenTarget(
  docArea: DocWorkspace,
  ref: TabRef,
  paneOpen: boolean,
  groupIdHint?: string,
): PaneOpenTarget | null {
  // 设置页、智能体页与知识库都是顶栏常驻应用页：它们必须顶掉副栏，不能开进副栏
  if (ref.kind === 'settings' || ref.kind === 'agentTeam' || ref.kind === 'knowledge') return null
  const groupId = groupIdHint ?? docArea.focus
  const group = groupOf(docArea, groupId)
  if (!group || !group.active) return null
  const active = group.tabs.find((t) => t.id === group.active)
  if (!active || active.ref.kind !== 'agentTeam') return null
  if (!paneOpen && !wantsPaneByKind(ref)) return null
  return { groupId, chatTabId: active.id }
}
