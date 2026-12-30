import { readUserSettings, settingsRevision, settingsUid, writeUserSettings } from '../lib/userSettings'
import { DEFAULT_PERSONA, type Persona } from './persona'
import { DEFAULT_DOC_FORMAT, type DocFormat } from './docFormat'
import { migrateTutorStrategies } from './strategy'

/**
 * The super tutor's own settings (separate from global settings).
 *
 * Why a separate set instead of folding into ai/settings: that slice answers "which
 * provider's which model, and what the Key is" — the common base for all site-wide AI
 * features (description generation, grading, short definitions); this slice only answers
 * "how this Agent runs": which directories it can touch, which prompt files it has, which
 * model each entity uses. The former affects a broad area when changed once; the latter
 * only affects the conversation area. The UI therefore has two windows too.
 *
 * It lives in the same user config file (the agent section of setting.yaml): it is likewise
 * "follows the user" — same file, same lifecycle; only the module is separate.
 */

import type { AgentProfile } from './agentProfile'
import { AGENT_ROLE_IDS } from './agentSchema'
import { normalizeAgentProfileRecord } from './agentConfig'
import {
  externalAgentProfileOf,
  externalAgentRevision,
  externalPromptFileSettings,
  getExternalAgents,
  subscribeExternalAgents,
} from './externalAgentStore'
import { DEFAULT_PROMPT_FILE_SETTINGS, normalizePromptFileSettings, type PromptFileSettings } from './promptFiles'

export interface AgentSettings {
  version?: number
  /**
   * Prompt files (see agent/promptFiles): built-in segments read-only, external files
   * writable; order / disabled save the injection order and on/off per agent × role|work
   * layer.
   */
  promptFiles: PromptFileSettings
  /**
   * Base native-tool security permission config:
   * target data directories are fully allowed by default; external real-system directories
   * must be whitelisted here.
   */
  /**
   * The agent's standalone settings (per-agent profile, see agent/agentProfile): in the agent
   * team, each voice (built-in role and external agent) has its own name, avatar, api
   * additions, workflow, provider-model, and thinking level. Missing fields = follow the
   * global default.
   */
  profiles?: Record<string, AgentProfile>
}

export const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  version: 1,
  promptFiles: DEFAULT_PROMPT_FILE_SETTINGS,
  profiles: {},
}

/**
 * Normalize. What is stored may be an old version, a hand-edited YAML, or written by
 * another version — treat all as "fill what's missing, clamp what's out of range", never
 * throwing: if settings cannot be read, the app must not fail to start.
 */
export function normalizeAgentSettings(raw: unknown): AgentSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<AgentSettings>
  /** Retired legacy field: used only for one-time migration; both read and write go through legacy */
  const legacy = src as Partial<AgentSettings> & {
    persona?: string
    docFormat?: string
    customPersonas?: Persona[]
    customDocFormats?: DocFormat[]
  }
  const customPersonas = Array.isArray(legacy.customPersonas)
    ? legacy.customPersonas.filter(
        (p): p is Persona =>
          !!p &&
          typeof p.id === 'string' &&
          typeof p.label === 'string' &&
          typeof p.instruction === 'string',
      )
    : []
  const customDocFormats = Array.isArray(legacy.customDocFormats)
    ? legacy.customDocFormats.filter(
        (f): f is DocFormat =>
          !!f &&
          typeof f.id === 'string' &&
          typeof f.label === 'string' &&
          typeof f.instruction === 'string',
      )
    : []
  /**
   * Agent standalone settings (profiles): built-in roles only. External agents keep their
   * complete profile inside `agents/{id}/agent.json` (merged into the runtime view after load,
   * never written back to setting.yaml).
   */
  const profiles: Record<string, AgentProfile> = {}
  if (src.profiles && typeof src.profiles === 'object') {
    for (const id of AGENT_ROLE_IDS) {
      const value = src.profiles[id]
      if (!value || typeof value !== 'object') continue
      const next = normalizeAgentProfileRecord(value)
      if (next && Object.keys(next).length) profiles[id] = next
    }
  }
  /**
   * The tutor's existing "persona / document format" is the starting point for strategy
   * migration:
   * - Personas, document formats, and custom items selected in old settings are all folded
   *   into the tutor's role / work strategy classes;
   * - Only done when tutor has no strategies field; afterward if the user clears strategies
   *   it is respected (no auto-resurrection).
   */
  if (!profiles.tutor?.strategies) {
    const strategies = migrateTutorStrategies({
      persona: legacy.persona ?? DEFAULT_PERSONA,
      customPersonas,
      docFormat: legacy.docFormat ?? DEFAULT_DOC_FORMAT,
      customDocFormats,
    })
    profiles.tutor = { ...(profiles.tutor ?? {}), strategies }
  }

  return {
    version: 1,
    promptFiles: normalizePromptFileSettings(src.promptFiles),
    profiles,
  }
}

/* ---------- read / write ---------- */

// Same caching scheme as ai/settings: the key is "user + config version + external revision",
// naturally invalidated on user switch, reload or external agent.json changes.
let cache: { key: string; value: AgentSettings } | null = null

const cacheKey = (): string => `${settingsUid() ?? ''}#${settingsRevision()}#${externalAgentRevision()}`

function mergeExternalSettings(base: AgentSettings): AgentSettings {
  const externalProfiles = getExternalAgents()
  const externalPromptFiles = externalPromptFileSettings()
  if (!externalProfiles.length && !externalPromptFiles.order && !externalPromptFiles.disabled) return base
  const profiles: Record<string, AgentProfile> = { ...(base.profiles ?? {}) }
  for (const agent of externalProfiles) profiles[agent.id] = externalAgentProfileOf(agent)
  const order = { ...(base.promptFiles.order ?? {}), ...(externalPromptFiles.order ?? {}) }
  const disabled = { ...(base.promptFiles.disabled ?? {}), ...(externalPromptFiles.disabled ?? {}) }
  return {
    version: 1,
    profiles,
    promptFiles: {
      ...(Object.keys(order).length ? { order } : {}),
      ...(Object.keys(disabled).length ? { disabled } : {}),
    },
  }
}

export function loadAgentSettings(): AgentSettings {
  const key = cacheKey()
  if (cache && cache.key === key) return cache.value
  const base = normalizeAgentSettings(readUserSettings('agent'))
  cache = { key, value: mergeExternalSettings(base) }
  return cache.value
}

export function saveAgentSettings(next: AgentSettings): void {
  // normalizeAgentSettings drops external profiles / prompt-file entries: only built-in
  // settings are ever written to setting.yaml.
  const value = normalizeAgentSettings(next)
  writeUserSettings('agent', value)
  cache = null
  for (const listener of [...listeners]) listener()
}

/* ---------- change subscription ---------- */

const listeners = new Set<() => void>()

/** For useSyncExternalStore: agent settings are module-level state; without notification the UI holds a stale snapshot */
export function subscribeAgentSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// External directory changes (agent.json write / refresh / delete) must repaint every settings
// subscriber too, because loadAgentSettings merges them into the same snapshot.
subscribeExternalAgents(() => {
  cache = null
  for (const listener of [...listeners]) listener()
})
