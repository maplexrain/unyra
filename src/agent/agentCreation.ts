/**
 * Host implementation of `api.agent.create(...)`, exposed only to the built-in creator role.
 *
 * The creator role turns a natural-language description into a small declarative spec; this
 * module validates that spec, fills safe defaults, and persists a normal external agent
 * directory through the same store path the roster uses for manual creation.
 */
import { AGENT_AVATARS } from './agentProfile'
import { createExternalAgent } from './externalAgentStore'

export type CreatorBaseRole = 'tutor' | 'examiner' | 'designer'

export interface AgentCreateResult {
  ok: boolean
  agent?: {
    id: string
    name: string
    bio: string
    avatar: string
    baseRole: CreatorBaseRole
  }
  summary?: string
  error?: string
}

const CREATOR_BASE_ROLES: readonly CreatorBaseRole[] = ['tutor', 'examiner', 'designer']
const FALLBACK_CREATOR_AVATAR = 'spark'
const MAX_NAME_CHARS = 80
const MAX_BIO_CHARS = 200
const MAX_PROMPT_CHARS = 20000

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function fallbackBio(rolePrompt: string): string {
  const firstLine = rolePrompt
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*\-\d.\s]+/, '').trim())
    .find(Boolean)
  return (firstLine ?? '').slice(0, 120)
}

/**
 * Validate the model-provided creation spec and create the external agent.
 * Never throws: all failures come back as `{ ok: false, error }` so the role can correct a field.
 */
export async function createExternalAgentFromSpec(input: unknown): Promise<AgentCreateResult> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'agent.create expects one object: { name, bio, rolePrompt, avatar?, baseRole? }' }
  }
  const raw = input as Record<string, unknown>
  const name = cleanText(raw.name, MAX_NAME_CHARS)
  if (!name) return { ok: false, error: 'name is required and must be a non-empty string' }

  const rolePrompt = cleanText(
    raw.rolePrompt ?? raw.prompt ?? raw.systemPrompt ?? raw.instructions,
    MAX_PROMPT_CHARS,
  )
  if (!rolePrompt) {
    return {
      ok: false,
      error: 'rolePrompt is required: provide the new agent\'s complete self-contained system instructions',
    }
  }

  const bio = cleanText(raw.bio ?? raw.description, MAX_BIO_CHARS) || fallbackBio(rolePrompt)
  const avatarRaw = cleanText(raw.avatar, 80)
  const avatar = AGENT_AVATARS.some((item) => item.id === avatarRaw) ? avatarRaw : FALLBACK_CREATOR_AVATAR
  const baseRaw = cleanText(raw.baseRole, 20).toLowerCase()
  const baseRole = (CREATOR_BASE_ROLES as readonly string[]).includes(baseRaw)
    ? (baseRaw as CreatorBaseRole)
    : 'tutor'

  const created = await createExternalAgent(name, {
    bio,
    avatar,
    baseRole,
    prompts: [
      {
        id: 'role-prompt',
        name: 'Role instructions',
        layer: 'role',
        content: rolePrompt,
      },
    ],
  })
  if (!created) {
    return { ok: false, error: 'Failed to persist the new agent directory; try again' }
  }

  const resolvedBase = (CREATOR_BASE_ROLES as readonly string[]).includes(created.baseRole ?? '')
    ? (created.baseRole as CreatorBaseRole)
    : baseRole
  const agent = {
    id: created.id,
    name: created.name,
    bio: created.bio ?? bio,
    avatar: created.avatar ?? avatar,
    baseRole: resolvedBase,
  }
  return {
    ok: true,
    agent,
    summary: `Created external agent "${agent.name}" (id: ${agent.id}); it is already in the roster.`,
  }
}
