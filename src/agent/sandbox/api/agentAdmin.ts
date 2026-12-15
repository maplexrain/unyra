/**
 * agentAdmin group: nvwa's dedicated external-agent management surface.
 *
 * Kept separate from the read-only `agent` directory: here external agent config under
 * users/ can be modified; built-in ids are always rejected. The implementation is injected
 * by the host (see learn/useAgent/toolRig); the sandbox only owns the parameter shape and
 * logging.
 */
import { wrapApi } from '../wrap'
import type { SandboxCall, SandboxOptions } from '../types'
import type { AgentProfile, AgentPrompt, AgentApiAddition } from '../../agentProfile'
import type { WorkflowDefinition } from '../../workflow/types'

export interface AgentAdminPromptInput extends AgentPrompt {}

export interface AgentAdminSummary {
  id: string
  name: string
  bio?: string
  avatar?: string
  promptCount: number
  apiAdditionCount: number
  workflowCount: number
}

export interface AgentAdminDetail extends AgentAdminSummary {
  prompts: AgentPrompt[]
  apiAdditions: AgentApiAddition[]
  workflowDefs: WorkflowDefinition[]
  providerId?: string
  model?: string
  effort?: AgentProfile['effort']
}

export interface AgentAdminCreateInput {
  name: string
  bio?: string
  avatar?: string
  prompts?: AgentAdminPromptInput[]
  apiAdditions?: AgentApiAddition[]
  workflowDefs?: WorkflowDefinition[]
  providerId?: string
  model?: string
  effort?: AgentProfile['effort']
}

export type AgentAdminUpdateInput = Partial<Omit<AgentAdminCreateInput, 'name'>> & { name?: string }

export interface AgentAdminResult {
  ok: boolean
  agent?: AgentAdminDetail
  error?: string
}

export interface AgentAdminOps {
  list(): AgentAdminSummary[]
  get(id: string): Promise<AgentAdminResult>
  create(input: AgentAdminCreateInput): Promise<AgentAdminResult>
  update(id: string, patch: AgentAdminUpdateInput): Promise<AgentAdminResult>
  remove(id: string, confirm: boolean): Promise<AgentAdminResult>
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const asText = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback)

const idOf = (value: unknown, fallback?: unknown): string =>
  typeof value === 'string' ? value : asText(asRecord(value).id, asText(fallback))

export function installAgentAdmin(
  api: Record<string, unknown>,
  opts: SandboxOptions,
  log: SandboxCall[],
): void {
  if (!opts.agentAdmin) return
  const ops = opts.agentAdmin
  wrapApi(api, 'agentAdmin.list', () => {
    const agents = ops.list()
    return { agents, count: agents.length }
  }, log)
  wrapApi(api, 'agentAdmin.get', (args) => ops.get(idOf(args[0])), log)
  wrapApi(api, 'agentAdmin.create', (args) => ops.create(asRecord(args[0]) as unknown as AgentAdminCreateInput), log)
  wrapApi(api, 'agentAdmin.update', (args) => {
    const id = idOf(args[0])
    const first = asRecord(args[0])
    const patch = asRecord(typeof args[0] === 'string' ? args[1] : first.patch ?? args[1])
    return ops.update(id, patch as unknown as AgentAdminUpdateInput)
  }, log)
  wrapApi(api, 'agentAdmin.remove', (args) => {
    const a = typeof args[0] === 'string' ? { id: args[0], confirm: args[1] } : asRecord(args[0])
    return ops.remove(asText(a.id), a.confirm === true)
  }, log)
}
