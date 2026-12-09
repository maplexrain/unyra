/**
 * 目标自动命名。
 *
 * 新建目标给的是「新目标 [n]」这种占位名；等真正聊起来以后，用户不会专门去改名，
 * 目标列表就会一直是一排「新目标」。这里在**群聊 / 私聊的第一条用户消息**之后，
 * 用那句话的意图起一个短名，只在目标还停留在占位名时生效——用户手动改过的名字
 * 绝不能被动。
 *
 * 命名本身是旁路：失败不打断消息发送。没有可用模型时退回“首条消息的前 40 字”，
 * 至少比占位名更能认出目标。上限由 `GOAL_TITLE_MAX_CHARS` 硬卡，不依赖模型听话。
 */
import type { LearnStore } from './types'
import { renameGoalInStore } from './v4/storeOps'
import { cleanTitle, GOAL_TITLE_MAX_CHARS, generateGoalTitle } from './title'

/** 占位目标名：空串、裸「新目标」、以及「新目标 [n] /（n）」这些默认编号 */
export function isUntitledGoalTitle(title: string | undefined | null): boolean {
  const text = (title ?? '').trim()
  if (!text) return true
  if (text === '新目标') return true
  return /^新目标\s*[\[(（]\s*\d+\s*[\])）]$/.test(text)
}

/** 模型不可用时的兜底：把首条消息收拾成不超过 40 字符的一行 */
export function fallbackGoalTitle(text: string): string {
  return cleanTitle(text, GOAL_TITLE_MAX_CHARS)
}

const naming = new Set<string>()

/**
 * 若这个目标还是占位名，用 `text`（第一条用户消息）起名并写回。
 * 调用方可以 fire-and-forget；同一目标同时只跑一次，失败安静退回兜底标题。
 */
export async function maybeAutoNameGoal(opts: {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  goalId: string | null | undefined
  text: string
}): Promise<void> {
  const { getLatest, set, goalId } = opts
  const source = opts.text.trim()
  if (!goalId || !source) return
  // 测试与早期的桥在 store 尚未 hydrate 时会给出空值，命名只是旁路，不能把消息发送带崩
  const goals = getLatest()?.goals
  if (!Array.isArray(goals)) return
  const goal = goals.find((g) => g.id === goalId)
  if (!goal || !isUntitledGoalTitle(goal.title)) return
  if (naming.has(goalId)) return

  naming.add(goalId)
  try {
    let title = ''
    try {
      title = await generateGoalTitle({ text: source })
    } catch {
      // 没有模型 / 网络失败：先用首条消息兜底，下一轮不会重试（标题已经不是占位名了）
      title = fallbackGoalTitle(source)
    }
    if (!title) return

    // 模型回来时目标可能已被用户改名或删掉：重新读最新状态，只改仍占位的那一个
    const latest = getLatest()
    const current = latest?.goals?.find((g) => g.id === goalId)
    if (!current || !isUntitledGoalTitle(current.title)) return
    const renamed = renameGoalInStore(latest, goalId, title)
    if (renamed.ok) set(renamed.store)
  } finally {
    naming.delete(goalId)
  }
}
