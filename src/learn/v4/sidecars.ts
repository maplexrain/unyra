/**
 * Goal-level sidecar files (fixed V4 filenames, alongside `manifest.json`).
 *
 * These are not nodes and should not be split into directories by title:
 * - `chat.json` conversation (all nodes under the goal share context)
 * - `mind.json` working memory
 * - `method.json` goal-level functions
 * - `workflow.json` goal-level workflows
 * - `static/manifest.json` static resource manifest
 * - `relay.json` 数据中转站（目标级共享，name → record；旧版 tmp.json 不再读取）
 *
 * Shapes follow the V3 files of the same name: migration can move them verbatim, and
 * read-back needs no second conversion.
 */

import type { LearnStore, MemoryItem, RelayBook } from '../types'
import { emptyMemoryStore, LEGACY_MEMORY_AGENT } from '../memory'
import { isSafeAgentId } from '../../agent/agentPaths'
import { normalizeRelayBook } from '../../lib/relayStore'
import { normalizeQuestionBankItems, type QuestionBankItem } from '../questionBank'
import { roleOfConversation } from '../roleWork/roles'
import {
  AGENTS_DIR,
  agentChatPath,
  goalChatPath,
  goalMethodPath,
  goalMindPath,
  goalQuestionBankPath,
  goalRelayPath,
  goalStaticManifestPath,
  goalWorkflowPath,
} from './paths'

export interface GoalSidecars {
  conversations?: LearnStore['conversations']
  /** Personal working memory within a goal: agent id → entry (legacy files were bare arrays; the read side folds them into the mentor) */
  workMemory?: Record<string, MemoryItem[]>
  methods?: NonNullable<LearnStore['methods']>[string]
  workflows?: NonNullable<LearnStore['workflows']>['byGoal'][string]
  resources?: LearnStore['resources'][string]
  relay?: RelayBook
  /** Goal-level flat question bank (question-bank.json); absent when empty. */
  questionBank?: QuestionBankItem[]
}

export interface SidecarStorage {
  readJson: <T>(rel: string) => Promise<T | null>
}

const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`

/**
 * Persisted text for goal-level sidecar files. Empty collections are not written (same
 * discipline as V3: an empty manifest only makes readers think something was stored here).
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

  const relay = store.relay?.[goalId] ?? {}
  if (Object.keys(relay).length) files.set(goalRelayPath(goalId), json({ version: 1, records: relay }))

  const questions = store.questionBank?.[goalId] ?? []
  if (questions.length) files.set(goalQuestionBankPath(goalId), json({ version: 1, questions }))
  return files
}

/**
 * Goal-less conversations (unassociated direct chats and independent group chats) live in
 * their owning agent's own `agents/{agentId}/chat.json`: no `goals/{id}/chat.json` can own
 * them, and dropping them made direct sessions vanish on restart.
 */
export function agentConversationSidecars(store: LearnStore): Map<string, string> {
  const files = new Map<string, string>()
  const byAgent = new Map<string, LearnStore['conversations']>()
  for (const conv of store.conversations) {
    if (conv.goalId) continue
    const agentId = roleOfConversation(conv)
    if (!isSafeAgentId(agentId)) continue
    const list = byAgent.get(agentId) ?? []
    list.push(conv)
    byAgent.set(agentId, list)
  }
  for (const [agentId, conversations] of byAgent) {
    files.set(agentChatPath(agentId), json({ version: 1, conversations }))
  }
  return files
}

/** Read every agent's conversation sidecar; missing or bad files yield no conversations */
export async function readAgentConversations(
  storage: SidecarStorage & { listDir: (rel: string) => Promise<Array<{ name: string; dir: boolean }>> },
): Promise<LearnStore['conversations']> {
  const entries = await storage.listDir(AGENTS_DIR)
  const loaded = await Promise.all(
    entries
      .filter((entry) => entry.dir && isSafeAgentId(entry.name))
      .map((entry) => storage.readJson<{ conversations?: LearnStore['conversations'] }>(agentChatPath(entry.name))),
  )
  const conversations: LearnStore['conversations'] = []
  for (const chat of loaded) {
    if (Array.isArray(chat?.conversations)) conversations.push(...chat.conversations)
  }
  // The same conversation can exist in two agent files after a role is hidden/renamed (e.g. an
  // old creator sidecar plus a tutor sidecar written while creator was misclassified). Keep one
  // copy per id — preferring the newest / richest — so a reload never grows the session list.
  const byId = new Map<string, LearnStore['conversations'][number]>()
  for (const conv of conversations) {
    if (!conv || typeof conv.id !== 'string' || !conv.id) continue
    const prev = byId.get(conv.id)
    if (
      !prev ||
      (conv.updatedAt ?? 0) > (prev.updatedAt ?? 0) ||
      ((conv.updatedAt ?? 0) === (prev.updatedAt ?? 0) && (conv.messages?.length ?? 0) > (prev.messages?.length ?? 0))
    ) {
      byId.set(conv.id, conv)
    }
  }
  return [...byId.values()]
}

/** Merge conversations into the store, deduped by id */
export function mergeConversations(store: LearnStore, conversations: LearnStore['conversations'] | undefined): LearnStore {
  if (!conversations?.length) return store
  const known = new Set(store.conversations.map((c) => c.id))
  const add: LearnStore['conversations'] = []
  for (const conv of conversations) {
    if (!conv?.id || known.has(conv.id)) continue
    known.add(conv.id)
    add.push(conv)
  }
  return add.length ? { ...store, conversations: [...store.conversations, ...add] } : store
}

/** Read back a goal's three sidecar kinds; a bad file skips just that one copy */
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
  const relay = await storage.readJson<{ records?: RelayBook }>(goalRelayPath(goalId))
  const relayBook = relay?.records ? normalizeRelayBook(relay.records) : undefined
  const questionBankFile = await storage.readJson<{ questions?: unknown }>(goalQuestionBankPath(goalId))
  const questionBank = normalizeQuestionBankItems(questionBankFile?.questions)
  return {
    ...(chat?.conversations?.length ? { conversations: chat.conversations } : {}),
    ...(workMemory && Object.keys(workMemory).length ? { workMemory } : {}),
    ...(method?.methods?.length ? { methods: method.methods } : {}),
    ...(workflow?.workflows?.length ? { workflows: workflow.workflows } : {}),
    ...(resources?.resources?.length ? { resources: resources.resources } : {}),
    ...(relayBook && Object.keys(relayBook).length ? { relay: relayBook } : {}),
    ...(questionBank.length ? { questionBank } : {}),
  }
}

/** Merge sidecar content into the store (conversation deduped by id; everything else replaced wholesale) */
export function mergeGoalSidecars(store: LearnStore, goalId: string, side: GoalSidecars): LearnStore {
  let next = mergeConversations(store, side.conversations)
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
  if (side.relay && Object.keys(side.relay).length) {
    next = { ...next, relay: { ...(next.relay ?? {}), [goalId]: side.relay } }
  }
  if (side.questionBank?.length) {
    next = { ...next, questionBank: { ...(next.questionBank ?? {}), [goalId]: side.questionBank } }
  }
  return next
}
