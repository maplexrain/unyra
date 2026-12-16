/**
 * nvwa's agentAdmin host implementation: create / read / update / delete for external agents.
 *
 * Two sources of truth must be written together:
 * - `users/<uid>/agents/<id>/agent.json` and its directory (source of truth for identity /
 *   avatar file / prompt file);
 * - `setting.yaml` profiles (AgentProfile: name / bio / prompt / API additions / workflow /
 *   model).
 *
 * Built-in ids are always rejected; deletion is an irreversible whole-directory removal, so
 * the caller must first obtain the user's explicit consent.
 */
import {
  AGENT_AVATARS,
  resetAgentProfile,
  updateAgentProfile,
  type AgentApiAddition,
  type AgentPrompt,
  type AgentProfile,
} from './agentProfile'
import { loadAgentSettings } from './settings'
import {
  createExternalAgent,
  deleteExternalAgent,
  getExternalAgents,
  updateExternalAgent,
} from './externalAgentStore'
import { SANDBOX_API_CATALOG } from './apiCatalog'
import { normalizeWorkflowDefinitions } from './workflow/types'
import { writeUserImage } from '../lib/storage'
import type {
  AgentAdminCreateInput,
  AgentAdminDetail,
  AgentAdminOps,
  AgentAdminResult,
  AgentAdminSummary,
  AgentAdminUpdateInput,
} from './sandbox/api/agentAdmin'

const API_GROUP_KEYS = new Set(SANDBOX_API_CATALOG.map((group) => group.key))

function profileFor(id: string): AgentProfile {
  return loadAgentSettings().profiles?.[id] ?? {}
}

function summaryOf(id: string): AgentAdminSummary | null {
  const cfg = getExternalAgents().find((agent) => agent.id === id)
  if (!cfg) return null
  const profile = profileFor(id)
  return {
    id,
    name: profile.name?.trim() || cfg.name,
    bio: profile.bio?.trim() || cfg.bio,
    avatar: profile.avatar?.trim() || cfg.avatar,
    promptCount: profile.prompts?.length ?? 0,
    apiAdditionCount: profile.apiAdditions?.length ?? 0,
    workflowCount: profile.workflowDefs?.length ?? 0,
  }
}

function detailOf(id: string): AgentAdminDetail | null {
  const summary = summaryOf(id)
  if (!summary) return null
  const profile = profileFor(id)
  return {
    ...summary,
    prompts: profile.prompts ?? [],
    apiAdditions: profile.apiAdditions ?? [],
    workflowDefs: profile.workflowDefs ?? [],
    providerId: profile.providerId,
    model: profile.model,
    effort: profile.effort,
  }
}

function sanitizePrompts(value: unknown): AgentPrompt[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value
    .map((item, index): AgentPrompt | null => {
      if (!item || typeof item !== 'object') return null
      const raw = item as Record<string, unknown>
      const content = typeof raw.content === 'string' ? raw.content : ''
      if (!content.trim()) return null
      return {
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `prompt-${index + 1}`,
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : `Prompt ${index + 1}`,
        layer: raw.layer === 'work' ? 'work' : 'role',
        content,
      }
    })
    .filter((item): item is AgentPrompt => Boolean(item))
}

function sanitizeApiAdditions(value: unknown): AgentApiAddition[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: AgentApiAddition[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const raw = item as Record<string, unknown>
    const group = typeof raw.group === 'string' ? raw.group.trim() : ''
    const key = `${raw.layer === 'work' ? 'work' : 'role'}:${group}`
    if (!group || !API_GROUP_KEYS.has(group) || seen.has(key)) continue
    seen.add(key)
    out.push({ layer: raw.layer === 'work' ? 'work' : 'role', group })
  }
  return out
}

function sanitizeAvatar(value: unknown): { profileAvatar?: string; fileAvatar?: string; dataUrl?: string } {
  if (typeof value !== 'string' || !value.trim()) return {}
  const raw = value.trim()
  if (raw.startsWith('data:image/')) return { dataUrl: raw }
  if (AGENT_AVATARS.some((avatar) => avatar.id === raw)) return { profileAvatar: raw }
  return { profileAvatar: raw, fileAvatar: raw }
}

function profilePatchOf(input: AgentAdminCreateInput | AgentAdminUpdateInput): Partial<AgentProfile> {
  const patch: Partial<AgentProfile> = {}
  if (input.name !== undefined) patch.name = input.name.trim().slice(0, 80)
  if (input.bio !== undefined) patch.bio = input.bio.trim().slice(0, 200) || undefined
  if (input.providerId !== undefined) patch.providerId = input.providerId.trim() || undefined
  if (input.model !== undefined) patch.model = input.model.trim() || undefined
  if (input.effort !== undefined) patch.effort = input.effort
  const prompts = sanitizePrompts(input.prompts)
  if (prompts) patch.prompts = prompts
  const additions = sanitizeApiAdditions(input.apiAdditions)
  if (additions) patch.apiAdditions = additions
  if (input.workflowDefs !== undefined) patch.workflowDefs = normalizeWorkflowDefinitions(input.workflowDefs)
  return patch
}

async function applyAvatar(
  id: string,
  avatar: string | undefined,
): Promise<{ profileAvatar?: string; fileAvatar?: string }> {
  if (!avatar) return {}
  const parsed = sanitizeAvatar(avatar)
  if (!parsed.dataUrl) return parsed
  const mime = /^data:image\/([a-z0-9.+-]+);base64,/i.exec(parsed.dataUrl)?.[1]?.toLowerCase() ?? 'png'
  const ext = mime === 'jpeg' ? 'jpg' : mime === 'svg+xml' ? 'svg' : mime
  const fileName = `avatar-${Date.now()}.${ext}`
  const rel = `agents/${id}/assets/${fileName}`
  if (!(await writeUserImage(rel, parsed.dataUrl))) return {}
  return { profileAvatar: rel, fileAvatar: `assets/${fileName}` }
}

export function createAgentAdminOps(): AgentAdminOps {
  return {
    list: () => getExternalAgents().map((agent) => summaryOf(agent.id)).filter((x): x is AgentAdminSummary => Boolean(x)),

    get: async (id) => {
      const detail = detailOf(id)
      return detail ? { ok: true, agent: detail } : { ok: false, error: `External agent "${id}" does not exist` }
    },

    create: async (input): Promise<AgentAdminResult> => {
      const name = typeof input?.name === 'string' ? input.name.trim() : ''
      if (!name) return { ok: false, error: 'Creating an external agent requires name' }
      const created = await createExternalAgent(name)
      if (!created) return { ok: false, error: 'Creation failed: directory write denied' }
      const avatarWrite = await applyAvatar(created.id, input.avatar)
      const patch: Partial<AgentProfile> = {
        ...profilePatchOf(input),
        name: created.name,
        external: true,
        ...(avatarWrite.profileAvatar ? { avatar: avatarWrite.profileAvatar } : {}),
      }
      updateAgentProfile(created.id, patch)
      if (input.bio !== undefined || avatarWrite.fileAvatar) {
        await updateExternalAgent(created.id, {
          ...(input.bio !== undefined ? { bio: input.bio } : {}),
          ...(avatarWrite.fileAvatar ? { avatar: avatarWrite.fileAvatar } : {}),
        })
      }
      const detail = detailOf(created.id)
      return detail ? { ok: true, agent: detail } : { ok: false, error: 'Creation succeeded but read-back failed' }
    },

    update: async (id, input): Promise<AgentAdminResult> => {
      const existing = getExternalAgents().find((agent) => agent.id === id)
      if (!existing) return { ok: false, error: `外部智能体「${id}」不存在` }
      const avatarWrite = await applyAvatar(id, input.avatar)
      const patch = profilePatchOf(input)
      if (avatarWrite.profileAvatar) patch.avatar = avatarWrite.profileAvatar
      updateAgentProfile(id, { ...patch, external: true })
      if (input.bio !== undefined || avatarWrite.fileAvatar) {
        await updateExternalAgent(id, {
          ...(input.bio !== undefined ? { bio: input.bio } : {}),
          ...(avatarWrite.fileAvatar ? { avatar: avatarWrite.fileAvatar } : {}),
        })
      }
      const detail = detailOf(id)
      return detail ? { ok: true, agent: detail } : { ok: false, error: 'Read-back failed after update' }
    },

    remove: async (id, confirm): Promise<AgentAdminResult> => {
      if (!confirm) return { ok: false, error: 'Deletion requires confirm: true and the user\'s explicit consent first' }
      const existing = getExternalAgents().find((agent) => agent.id === id)
      if (!existing) return { ok: false, error: `外部智能体「${id}」不存在` }
      const removed = await deleteExternalAgent(id)
      if (!removed) return { ok: false, error: 'Deletion failed: directory removal denied' }
      resetAgentProfile(id)
      return { ok: true }
    },
  }
}
