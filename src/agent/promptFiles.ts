/**
 * Persistence description of prompt files.
 *
 * - Built-in files are system prompt segments compiled into code (one set each for the role /
 *   work layers), read-only;
 * - External files are shared files under `users/{uid}/prompts/*.xml` (legacy .md supported,
 *   see agent/promptFileStore); the content lives on disk, not in these settings;
 * - Each agent and each layer has its own order list: order is injection order. Ids in
 *   `disabled` are not injected.
 *
 * Only pure types and normalization live here; no prompt content is imported. Runtime assembly
 * is in learn/ai/promptFiles.
 */
import type { AgentProfileId } from './agentProfile'

export type PromptFileLayer = 'role' | 'work'

export interface PromptFileOrder {
  role?: string[]
  work?: string[]
}

export interface PromptFileSettings {
  /** agentId -> layer -> ordered id list; missing = built-in default order */
  order?: Partial<Record<AgentProfileId, PromptFileOrder>>
  /** agentId -> layer -> list of ids that stop being injected */
  disabled?: Partial<Record<AgentProfileId, PromptFileOrder>>
}

export const DEFAULT_PROMPT_FILE_SETTINGS: PromptFileSettings = {}

const PROMPT_FILE_AGENTS: readonly AgentProfileId[] = [
  'tutor',
  'dispatcher',
  'examiner',
  'designer',
]

function stringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))]
}

export function normalizePromptFileSettings(raw: unknown): PromptFileSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<PromptFileSettings>

  const order: Partial<Record<AgentProfileId, PromptFileOrder>> = {}
  const disabled: Partial<Record<AgentProfileId, PromptFileOrder>> = {}
  for (const id of PROMPT_FILE_AGENTS) {
    const rawOrder = src.order?.[id]
    const rawDisabled = src.disabled?.[id]
    if (rawOrder && typeof rawOrder === 'object') {
      const role = stringList(rawOrder.role)
      const work = stringList(rawOrder.work)
      if (role.length || work.length) order[id] = { ...(role.length ? { role } : {}), ...(work.length ? { work } : {}) }
    }
    if (rawDisabled && typeof rawDisabled === 'object') {
      const role = stringList(rawDisabled.role)
      const work = stringList(rawDisabled.work)
      if (role.length || work.length) disabled[id] = { ...(role.length ? { role } : {}), ...(work.length ? { work } : {}) }
    }
  }

  return {
    ...(Object.keys(order).length ? { order } : {}),
    ...(Object.keys(disabled).length ? { disabled } : {}),
  }
}
