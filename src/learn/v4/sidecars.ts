/**
 * 目标级附属文件（V4 固定文件名，与 `manifest.json` 同级）。
 *
 * 这些不是节点，也不该按标题分目录：
 * - `chat.json` 对话（目标下所有节点共用上下文）
 * - `mind.json` 工作记忆
 * - `method.json` 目标级函数
 * - `workflow.json` 目标级工作流
 * - `static/manifest.json` 静态资源清单
 * - `tmp.json` 临时变量（按节点分组）
 *
 * 形状沿用 V3 的同名文件，迁移可以原样搬、读回不用二次转换。
 */

import type { LearnStore, MemoryItem, TmpEntry } from '../types'
import { emptyMemoryStore, LEGACY_MEMORY_AGENT } from '../memory'
import { getAllNodes } from './selectors'
import {
  goalChatPath,
  goalMethodPath,
  goalMindPath,
  goalStaticManifestPath,
  goalTmpPath,
  goalWorkflowPath,
} from './paths'

export interface GoalSidecars {
  conversations?: LearnStore['conversations']
  /** 目标内的个人工作记忆：agent id → 条目（旧文件是裸数组，读侧归到导师） */
  workMemory?: Record<string, MemoryItem[]>
  methods?: NonNullable<LearnStore['methods']>[string]
  workflows?: NonNullable<LearnStore['workflows']>['byGoal'][string]
  resources?: LearnStore['resources'][string]
  tmp?: Record<string, Record<string, TmpEntry>>
}

export interface SidecarStorage {
  readJson: <T>(rel: string) => Promise<T | null>
}

const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`

/**
 * 目标级附属文件的落盘文本。空集合不写文件（与 V3 同一条纪律：
 * 空清单只会让读代码的人以为这里存过东西）。
 */
export function goalSidecarTexts(store: LearnStore, goalId: string): Map<string, string> {
  const files = new Map<string, string>()
  const conversations = store.conversations.filter((c) => c.goalId === goalId)
  if (conversations.length) files.set(goalChatPath(goalId), json({ version: 1, conversations }))

  const workByAgent: Record<string, MemoryItem[]> = {}
  for (const [agentId, personal] of Object.entries(store.memory?.personal ?? {})) {
    const items = personal.work[goalId] ?? []
    if (items.length) workByAgent[agentId] = items
  }
  if (Object.keys(workByAgent).length) files.set(goalMindPath(goalId), json({ version: 3, work: workByAgent }))

  const methods = store.methods?.[goalId] ?? []
  if (methods.length) files.set(goalMethodPath(goalId), json({ version: 1, methods }))

  const workflows = store.workflows?.byGoal?.[goalId] ?? []
  if (workflows.length) files.set(goalWorkflowPath(goalId), json({ version: 1, workflows }))

  const resources = store.resources?.[goalId] ?? []
  if (resources.length) files.set(goalStaticManifestPath(goalId), json({ version: 1, resources }))

  const tmp: Record<string, Record<string, TmpEntry>> = {}
  for (const node of getAllNodes(store)) {
    if (node.goalId !== goalId) continue
    const bag = store.tmp?.[node.id]
    if (bag && Object.keys(bag).length) tmp[node.id] = bag
  }
  if (Object.keys(tmp).length) files.set(goalTmpPath(goalId), json({ version: 1, nodes: tmp }))
  return files
}

/** 读回一个目标的三类附属内容；坏文件只跳过那一份 */
export async function readGoalSidecars(storage: SidecarStorage, goalId: string): Promise<GoalSidecars> {
  const chat = await storage.readJson<{ conversations?: GoalSidecars['conversations'] }>(goalChatPath(goalId))
  const mind = await storage.readJson<{ work?: GoalSidecars['workMemory'] | MemoryItem[] }>(goalMindPath(goalId))
  const workMemory = mind?.work
    ? Array.isArray(mind.work)
      ? { [LEGACY_MEMORY_AGENT]: mind.work }
      : mind.work
    : undefined
  const method = await storage.readJson<{ methods?: GoalSidecars['methods'] }>(goalMethodPath(goalId))
  const workflow = await storage.readJson<{ workflows?: GoalSidecars['workflows'] }>(goalWorkflowPath(goalId))
  const resources = await storage.readJson<{ resources?: GoalSidecars['resources'] }>(goalStaticManifestPath(goalId))
  const tmp = await storage.readJson<{ nodes?: GoalSidecars['tmp'] }>(goalTmpPath(goalId))
  return {
    ...(chat?.conversations?.length ? { conversations: chat.conversations } : {}),
    ...(workMemory && Object.keys(workMemory).length ? { workMemory } : {}),
    ...(method?.methods?.length ? { methods: method.methods } : {}),
    ...(workflow?.workflows?.length ? { workflows: workflow.workflows } : {}),
    ...(resources?.resources?.length ? { resources: resources.resources } : {}),
    ...(tmp?.nodes && Object.keys(tmp.nodes).length ? { tmp: tmp.nodes } : {}),
  }
}

/** 把附属内容并进 store（对话按 id 去重，其它整块替换） */
export function mergeGoalSidecars(store: LearnStore, goalId: string, side: GoalSidecars): LearnStore {
  let next = store
  if (side.conversations?.length) {
    const known = new Set(next.conversations.map((c) => c.id))
    const add = side.conversations.filter((c) => !known.has(c.id))
    if (add.length) next = { ...next, conversations: [...next.conversations, ...add] }
  }
  if (side.workMemory && Object.keys(side.workMemory).length) {
    const memory = next.memory ?? emptyMemoryStore()
    const personal = { ...memory.personal }
    for (const [agentId, items] of Object.entries(side.workMemory)) {
      if (!items.length) continue
      const prev = personal[agentId] ?? { long: [], work: {} }
      personal[agentId] = { ...prev, work: { ...prev.work, [goalId]: items } }
    }
    next = { ...next, memory: { ...memory, personal } }
  }
  if (side.methods?.length) next = { ...next, methods: { ...(next.methods ?? {}), [goalId]: side.methods } }
  if (side.workflows?.length) {
    const book = next.workflows ?? { global: [], byGoal: {} }
    next = { ...next, workflows: { ...book, byGoal: { ...book.byGoal, [goalId]: side.workflows } } }
  }
  if (side.resources?.length) next = { ...next, resources: { ...next.resources, [goalId]: side.resources } }
  if (side.tmp) next = { ...next, tmp: { ...next.tmp, ...side.tmp } }
  return next
}
