/**
 * 顶栏那颗「智能体」入口该打开哪一枚页签。
 *
 * 由来（用户 2026-12-02 二次报障的入口之一）：这颗按钮原先写的是
 * `group?.tabs.find((t) => t.ref.kind === 'agentTeam')`——**按组里第一枚智能体页签找**，
 * 与「当前目标是哪个」毫无关系。而复用 tab 组的机制决定了同一格里可以同时躺着好几个
 * 目标的智能体页（`ensureGoalAgentTeamTab` 把固定页签开在锚点大纲所在那一格，见
 * groups/goalAgentTeam）；于是一个人在 b 上点「智能体」，点开的是组里第一枚——很可能是
 * a 的：会话列表当场变成 a 的，而 activeGoalId 还是 b，资源管理器还亮着 b。
 *
 * 判据只有一条：这颗入口属于**当前目标**，就该打开当前目标的那一枚；只有当前目标没有
 * 自己的智能体页（旧存档 / 目标刚建）时才退回组里任意一枚，再不济才新开一张。
 */

import type { LearnTab } from '../../../learn/types'

/** 组里属于 goalId 的智能体页签 id；没有就退回组里第一枚智能体页签；都没有返回 null */
export function agentTeamTabIdFor(
  tabs: readonly LearnTab[] | undefined,
  goalId: string | null | undefined,
): string | null {
  const teams = (tabs ?? []).filter((t) => t.ref.kind === 'agentTeam')
  const mine = goalId
    ? teams.find((t) => t.ref.kind === 'agentTeam' && t.ref.goalId === goalId)
    : undefined
  return (mine ?? teams[0])?.id ?? null
}
