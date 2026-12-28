import { readUserSettings, settingsRevision, settingsUid, writeUserSettings } from '../lib/userSettings'
import { DEFAULT_PERSONA, type Persona } from './persona'
import { DEFAULT_DOC_FORMAT, type DocFormat } from './docFormat'
import { migrateTutorStrategies, normalizeAgentStrategies, refreshBuiltinStrategies } from './strategy'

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

import { REASONING_EFFORTS, type ReasoningEffort } from '../ai/types'
import { AGENT_VOICES, LEGACY_VOICE_ALIAS, RETIRED_AGENT_VOICES, type AgentProfile } from './agentProfile'
import { DEFAULT_PROMPT_FILE_SETTINGS, normalizePromptFileSettings, type PromptFileSettings } from './promptFiles'
import { normalizeWorkflowDefinitions } from './workflow/types'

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
   * Agent standalone settings (profiles): built-in roles and external agents share this
   * table.
   * Rebuilt field-by-field against a whitelist; a whole entry with a wrong shape is dropped,
   * shells are not stored; keys accept only safe ids (no path separator).
   */
  const profiles: Record<string, AgentProfile> = {}
  if (src.profiles && typeof src.profiles === 'object') {
    for (const [id, value] of Object.entries(src.profiles)) {
      if (!id.trim() || /[\\/]/.test(id) || id.startsWith('.')) continue
      // Retired built-in roles (dispatcher) have no successor: their stored overrides are dropped
      if (RETIRED_AGENT_VOICES.has(id)) continue
      if (!value || typeof value !== 'object') continue
      const rec = value as Partial<AgentProfile>
      const next: AgentProfile = {}
      // Identity fields store non-empty values: empty string and missing are synonymous (the display side falls back to default name/avatar), not persisted
      if (typeof rec.name === 'string' && rec.name.trim()) next.name = rec.name
      if (typeof rec.avatar === 'string' && rec.avatar.trim()) next.avatar = rec.avatar
      if (typeof rec.bio === 'string' && rec.bio.trim()) next.bio = rec.bio.trim()
      if (rec.external === true) next.external = true
      if (typeof rec.baseRole === 'string') {
        // The old baseRole of retired voices (researcher / fixer) maps to the successor, not silently dropped to "no base"
        const base = (AGENT_VOICES as readonly string[]).includes(rec.baseRole)
          ? (rec.baseRole as (typeof AGENT_VOICES)[number])
          : LEGACY_VOICE_ALIAS[rec.baseRole]
        if (base) next.baseRole = base as AgentProfile['baseRole']
      }
      // Entity-specific prompts: do not go through the file library; body and layering persist with the profile directly
      if (Array.isArray(rec.prompts)) {
        const seenIds = new Set<string>()
        const prompts: NonNullable<AgentProfile['prompts']> = []
        for (const item of rec.prompts) {
          if (!item || typeof item !== 'object') continue
          const id = typeof item.id === 'string' ? item.id.trim() : ''
          const content = typeof item.content === 'string' ? item.content : ''
          if (!id || seenIds.has(id) || !content.trim()) continue
          seenIds.add(id)
          prompts.push({
            id,
            name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Exclusive prompts',
            layer: item.layer === 'work' ? 'work' : 'role',
            content,
          })
        }
        if (prompts.length) next.prompts = prompts
      }
      // Workflows hang on the entity directly; there is no more workflowRefs / global workflowRegistry
      const defs = normalizeWorkflowDefinitions(rec.workflowDefs)
      if (defs.length) next.workflowDefs = defs
      // API additions: accept only valid role/work layers and non-empty group names
      if (Array.isArray(rec.apiAdditions)) {
        const seen = new Set<string>()
        const additions: NonNullable<AgentProfile['apiAdditions']> = []
        for (const item of rec.apiAdditions) {
          if (!item || typeof item !== 'object') continue
          const group = typeof item.group === 'string' ? item.group.trim() : ''
          const layer = item.layer === 'work' ? 'work' : item.layer === 'role' ? 'role' : null
          if (!layer || !group || group === 'core') continue
          const key = layer + ':' + group
          if (seen.has(key)) continue
          seen.add(key)
          additions.push({ layer, group })
        }
        if (additions.length) next.apiAdditions = additions
      }
      if (typeof rec.providerId === 'string' && rec.providerId.trim()) next.providerId = rec.providerId
      if (typeof rec.model === 'string' && rec.model.trim()) next.model = rec.model
      if (typeof rec.effort === 'string' && REASONING_EFFORTS.includes(rec.effort as ReasoningEffort)) {
        next.effort = rec.effort as ReasoningEffort
      }
      if (rec.strategies !== undefined) {
        const strategies = normalizeAgentStrategies(rec.strategies)
        if (strategies) next.strategies = refreshBuiltinStrategies(strategies)
      }
      if (Object.keys(next).length) profiles[id] = next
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

// Same caching scheme as ai/settings: the key is "user + config version", naturally invalidated on user switch or reload
let cache: { key: string; value: AgentSettings } | null = null

const cacheKey = (): string => `${settingsUid() ?? ''}#${settingsRevision()}`

export function loadAgentSettings(): AgentSettings {
  const key = cacheKey()
  if (cache && cache.key === key) return cache.value
  cache = { key, value: normalizeAgentSettings(readUserSettings('agent')) }
  return cache.value
}

export function saveAgentSettings(next: AgentSettings): void {
  const value = normalizeAgentSettings(next)
  cache = { key: cacheKey(), value }
  writeUserSettings('agent', value)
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
