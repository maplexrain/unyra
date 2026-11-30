/**
 * 智能体置顶管理与固定顺序（agentPinning）
 *
 * 核心规则：
 * 1. 不预设默认置顶：任何声部（包括经理龟）都只在用户手动置顶后进入置顶区。
 * 2. 用户可自由置顶 / 取消置顶所有声部（含外部智能体）。
 * 3. 排序策略：
 *    - 置顶项始终在非置顶项之前；
 *    - 其余不再看消息时间，按固定顺序：内置声部按 AGENT_ROSTER_ORDER，
 *      外部智能体排在内置之后、保持创建顺序；
 *    - 因此外部智能体只要不置顶，就永远在内置声部之下。
 */

import { AGENT_ROSTER_ORDER } from './agentRoster'
import type { AgentTeamMode } from './conversationList'

// v2：旧键里带着「经理龟默认置顶」的历史值，换键后不再把它当成用户偏好继承。
const PINNED_STORAGE_KEY = 'moji:agent-team:pinned:v2'

/** 历史接口保留：当前没有任何「不可撤销置顶」的声部 */
export const LOCKED_PINNED_AGENTS: readonly AgentTeamMode[] = []

/** 检查某个声部是否为不可撤销置顶（当前恒为 false） */
export function isPinLocked(_agentId: AgentTeamMode): boolean {
  return false
}

/** 从持久化存储读取当前置顶声部集合（默认空，全部由用户决定） */
export function loadPinnedAgents(): Set<AgentTeamMode> {
  const set = new Set<AgentTeamMode>()
  try {
    const raw = localStorage.getItem(PINNED_STORAGE_KEY)
    if (raw) {
      const arr = JSON.parse(raw) as string[]
      if (Array.isArray(arr)) {
        for (const item of arr) {
          // 外部智能体的 id 不在内置名单里，但同样允许置顶；只排除空串
          if (typeof item === 'string' && item.trim()) {
            set.add(item as AgentTeamMode)
          }
        }
      }
    }
  } catch {
    // 忽略异常并使用默认集合
  }
  return set
}

/** 保存置顶声部集合到持久化存储 */
export function savePinnedAgents(pinned: Set<AgentTeamMode>): void {
  try {
    const arr = Array.from(pinned)
    localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(arr))
  } catch {
    // 忽略异常
  }
}

/** 切换某个声部的置顶状态 */
export function toggleAgentPin(
  current: Set<AgentTeamMode>,
  agentId: AgentTeamMode,
): Set<AgentTeamMode> {
  const next = new Set<AgentTeamMode>(current)
  if (next.has(agentId)) {
    next.delete(agentId)
  } else {
    next.add(agentId)
  }
  savePinnedAgents(next)
  return next
}

/**
 * 对声部名册按【置顶优先 + 固定顺序】排序。
 *
 * 不再读取任何消息时间：内置声部按 AGENT_ROSTER_ORDER，外部智能体保持传入顺序
 * （名册侧已按 createdAt 排好），且未置顶的外部永远排在内置之后。
 *
 * @param items 待排序声部列表（内置在前、外部按创建顺序在后）
 * @param pinnedSet 当前置顶声部集合
 */
export function sortAgentsByPinAndOrder<T extends { id: AgentTeamMode }>(
  items: T[],
  pinnedSet: Set<AgentTeamMode>,
): T[] {
  return [...items].sort((a, b) => {
    const pinA = pinnedSet.has(a.id)
    const pinB = pinnedSet.has(b.id)

    // 1. 置顶项排在非置顶项前
    if (pinA && !pinB) return -1
    if (!pinA && pinB) return 1

    // 2. 同区内部固定顺序：内置先于外部，内置按注册表顺序
    const idxA = AGENT_ROSTER_ORDER.indexOf(a.id)
    const idxB = AGENT_ROSTER_ORDER.indexOf(b.id)
    const builtinA = idxA >= 0
    const builtinB = idxB >= 0
    if (builtinA !== builtinB) return builtinA ? -1 : 1
    if (builtinA) return idxA - idxB

    // 3. 外部智能体之间保持传入顺序（稳定排序，创建早的在上）
    return 0
  })
}
