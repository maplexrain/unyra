/**
 * 本文件负责：**「当前目标」只有一个值的最后一道关**——在每一次 store 写入时收敛 activeGoalId。
 *
 * 由来（用户 2026-12-02 二次报障）：「两个目标 a、b，人在 b，点交付打开一份文档，关掉回到
 * 智能体页时会话显示成 a 的、资源管理器却亮着 b」。上一轮（PR #248）把「落点 / 激活停在别
 * 目标的智能体页」这一条逐个写入口对齐了，并给资源管理器加了一层读时兜底；但那是**按路径
 * 打补丁**：只要还存在一条没被接上的写入口，同屏就又能出现两套「当前目标」。
 *
 * tab 组机制本身就是那个缺口：**所有目标的页签都住在同一格里**（见 groups/types 的
 * `DocGroup`），页签栏 / 资源管理器 / 顶栏按 `store.activeGoalId` 过滤，而智能体页里的会话按
 * **页签自己绑的目标**（`agentTeam` / `mind` 的 ref.goalId）分桶。两者的连接点只有「写入口
 * 顺手把 activeGoalId 带过去」这一条——纯函数 `settle` 在修 active 时会挑「组里第一枚
 * agentTeam」，它**不知道当前目标是哪个**；`goalTabGroup` 取「本目标名下第一枚页签」，而
 * 一枚目标的大纲可能排在它自己的智能体页之前。任一处挑到别目标的智能体页，眼前这屏就
 * 变成 a 的会话，activeGoalId 却还停在 b。
 *
 * 所以这里把这条不变量下沉到 store 的单一写入口（useLearnStore 的 `set`）：
 * **眼前焦点格激活的那一枚若是智能体类页签，它就是当前目标**。任何路径写进来的 store 都
 * 会过这一道，路径再多也不会分叉；写入口一旦对齐，页签栏、资源管理器、顶栏读同一份
 * activeGoalId，自然同屏一致（资源管理器那层读时兜底从此只是二道保险）。
 *
 * 只改 activeGoalId，不动 docArea：这里不做布局决策，只保证「一个值」。
 */

import type { LearnStore } from '../types'
import { nodeById } from '../v4/view'
import { goalOfAgentPageInView } from './goals'

/** 目标还在不在（被删掉的目标 id 会让 activeGoalId 变成一个死引用） */
function goalAlive(s: LearnStore, goalId: string | null | undefined): goalId is string {
  return !!goalId && s.goals.some((g) => g.id === goalId)
}

/**
 * 收敛「当前目标」：**眼前这屏是哪个目标的智能体页，当前目标就是它**。
 *
 * 三条规则，按优先级：
 * 1. 焦点格激活的是 `agentTeam` / `mind` 页签 → 目标 = 它绑的那个（这一条与
 *    `goalOfAgentPageInView` 同源，所以资源管理器的读时兜底永远与落盘值一致）；
 * 2. `activeGoalId` 指向一个已经不存在的目标（树被删、存档迁坏）→ 退回当前节点所属目标，
 *    再退到空；否则页签栏会按一个死 id 过滤，整栏只剩公共页签；
 * 3. 其余情况（眼前是文档 / 设置 / 空白）→ **不动**：切文档不该顺手换目标，
 *    那是 `retargetNode` 的职责，它比这里知道得多。
 *
 * 没变化时返回**原对象**：store 的身份就是渲染的判据，白造一份会让整棵学习区重渲染一次。
 */
export function reconcileCurrentGoal(s: LearnStore): LearnStore {
  const pageGoal = goalOfAgentPageInView(s.docArea)
  if (goalAlive(s, pageGoal)) {
    return s.activeGoalId === pageGoal ? s : { ...s, activeGoalId: pageGoal }
  }
  if (s.activeGoalId && !goalAlive(s, s.activeGoalId)) {
    const nodeGoal = s.activeNodeId ? (nodeById(s, s.activeNodeId)?.goalId ?? null) : null
    return { ...s, activeGoalId: goalAlive(s, nodeGoal) ? nodeGoal : null }
  }
  return s
}
