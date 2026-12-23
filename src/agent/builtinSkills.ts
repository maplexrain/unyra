/**
 * Built-in skills packaged in the read-only `@unyra` virtual directory.
 *
 * Layout (build-time, from `builtin/unyra/**`):
 * - global skills: `@unyra/skills/<dirName>/SKILL.md` (available to every agent)
 * - agent skills: `@unyra/agents/<agentId>/skills/<dirName>/SKILL.md` (only that agent)
 *
 * Only a minimal YAML frontmatter (`name`, `description`, optional `aliases`) is parsed here
 * and injected into prompts. The skill body (procedure, references, host dispatch details)
 * stays out of prompts and is read on demand via `api.files.read`.
 */
import { parse as parseYaml } from 'yaml'
import { BUILTIN_ALIAS } from './builtinVfs'
import { normalizeWorkflowDefinition, type WorkflowDefinition } from './workflow/types'
import { BUILTIN_VIRTUAL_FILES } from '../generated/builtinFiles'

export type BuiltinSkillKind = 'workflow' | 'content-generation' | 'skill'
export type BuiltinSkillScope = 'global' | 'agent'

export interface BuiltinWorkflowTrigger {
  name: string
  description: string
  instruction: string
  params: string[]
  prep?: 'ask' | 'show'
  runnable: boolean
  /** Display order in the built-in workflow list */
  order: number
}

export interface BuiltinSkillDefinition {
  dirName: string
  /** Scope determined by virtual storage layout, not by frontmatter metadata */
  scope: BuiltinSkillScope
  /** Owning agent id when scope is 'agent' */
  agentId: string | null
  /** Global skills are readable at `@unyra/skills/<dir>`; agent skills at `@unyra/agents/<id>/skills/<dir>` */
  absDir: string
  /** Minimal YAML frontmatter (name / description / aliases only) */
  frontmatter: string
  name: string
  description: string
  aliases: string[]
  /** null = available to every agent; otherwise exact agent ids */
  agents: string[] | null
  kind: BuiltinSkillKind
  workflowId: string
  sectionTitle: string
  overview: string[]
  order: number
  /** Skill body without the host-only dispatch contract block */
  body: string
  /** Host dispatch metadata parsed from a fenced YAML block inside the body (never in frontmatter) */
  trigger: BuiltinWorkflowTrigger | null
  /** Role-owned workflow definition parsed from the body contract */
  agentWorkflow: WorkflowDefinition | null
  /** Display order of `agentWorkflow` within its owning role */
  agentWorkflowOrder: number
}

interface ParsedSkillMarkdown {
  frontmatter: string
  yaml: Record<string, unknown>
  body: string
}

function splitSkillMarkdown(markdown: string): ParsedSkillMarkdown {
  const text = markdown.replace(/\r\n/g, '\n')
  if (!text.startsWith('---')) return { frontmatter: '', yaml: {}, body: text.trim() }
  const end = text.indexOf('\n---', 3)
  if (end < 0) return { frontmatter: '', yaml: {}, body: text.trim() }
  const frontmatter = text.slice(0, end + 4).trim()
  const rawYaml = frontmatter.replace(/^---\s*\n?/, '').replace(/\n?---\s*$/, '')
  let parsed: unknown = {}
  try {
    parsed = parseYaml(rawYaml)
  } catch {
    parsed = {}
  }
  const yaml = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  return { frontmatter, yaml, body: text.slice(end + 4).trim() }
}

/** Split the skill body into agent-facing prose and the optional host dispatch contract */
function splitBodyContract(body: string): { prose: string; contract: Record<string, unknown> | null } {
  const marker = /(?:^|\n)##\s+Dispatch contract\s*\n+/i.exec(body)
  if (!marker) return { prose: body.trim(), contract: null }
  const before = body.slice(0, marker.index).trim()
  const rest = body.slice(marker.index + marker[0].length)
  const fence = /^```ya?ml\s*\n([\s\S]*?)\n```/i.exec(rest.trim())
  if (!fence) return { prose: body.trim(), contract: null }
  let parsed: unknown = null
  try {
    parsed = parseYaml(fence[1])
  } catch {
    parsed = null
  }
  const contract =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  return { prose: before, contract }
}

function stringOf(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return String(value)
  return ''
}

function listOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(stringOf).filter(Boolean)
  if (typeof value === 'string') {
    return value
      .split(/[,，]/)
      .map((s) => s.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean)
  }
  return []
}

function triggerOf(value: unknown): BuiltinWorkflowTrigger | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const t = value as Record<string, unknown>
  const name = stringOf(t.name)
  const instruction = stringOf(t.instruction)
  if (!name || !instruction) return null
  const prepRaw = stringOf(t.prep)
  const prep = prepRaw === 'ask' || prepRaw === 'show' ? prepRaw : undefined
  return {
    name,
    description: stringOf(t.description),
    instruction,
    params: listOf(t.params),
    ...(prep ? { prep } : {}),
    runnable: t.runnable !== false,
    order: typeof t.order === 'number' && Number.isFinite(t.order) ? t.order : 1000,
  }
}

function agentWorkflowOf(value: unknown): WorkflowDefinition | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return normalizeWorkflowDefinition(value)
}

function agentWorkflowOrderOf(value: unknown): number {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 1000
  const raw = (value as Record<string, unknown>).order
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 1000
}

function parseBuiltinSkills(): BuiltinSkillDefinition[] {
  const out: BuiltinSkillDefinition[] = []
  for (const record of BUILTIN_VIRTUAL_FILES) {
    const globalMatch = /^skills\/([^/]+)\/SKILL\.md$/.exec(record.rel)
    const agentMatch = /^agents\/([^/]+)\/skills\/([^/]+)\/SKILL\.md$/.exec(record.rel)
    if (!globalMatch && !agentMatch) continue
    const dirName = agentMatch ? agentMatch[2] : globalMatch![1]
    const agentId = agentMatch ? agentMatch[1] : null
    const absDir = agentId
      ? `${BUILTIN_ALIAS}/agents/${agentId}/skills/${dirName}`
      : `${BUILTIN_ALIAS}/skills/${dirName}`
    const parsed = splitSkillMarkdown(record.content)
    const y = parsed.yaml
    const { prose, contract } = splitBodyContract(parsed.body)
    const rawContract = contract ?? {}
    const isWorkflow = dirName.startsWith('workflow-')
    const workflowId = isWorkflow ? dirName.replace(/^workflow-/, '') : ''
    const trigger = triggerOf(rawContract.trigger)
    const agentWorkflow = agentWorkflowOf(rawContract.agentWorkflow)
    const name = stringOf(y.name) || dirName
    const description = stringOf(y.description)
    const order = trigger?.order ?? (typeof y.order === 'number' && Number.isFinite(y.order) ? y.order : 1000)
    out.push({
      dirName,
      scope: agentId ? 'agent' : 'global',
      agentId,
      absDir,
      frontmatter: parsed.frontmatter,
      name,
      description,
      aliases: listOf(y.aliases),
      agents: agentId ? [agentId] : null,
      kind: isWorkflow ? 'workflow' : dirName === 'content-generation' ? 'content-generation' : 'skill',
      workflowId,
      sectionTitle: workflowId ? `${name} (${workflowId})` : name,
      overview: workflowId ? [`- ${name} (\`${workflowId}\`): ${description}`] : [],
      order,
      body: prose,
      trigger,
      agentWorkflow,
      agentWorkflowOrder: agentWorkflowOrderOf(rawContract.agentWorkflow),
    })
  }
  return out.sort(
    (a, b) =>
      a.order - b.order ||
      a.absDir.localeCompare(b.absDir, 'en'),
  )
}

let cached: BuiltinSkillDefinition[] | null = null

export function builtinSkills(): BuiltinSkillDefinition[] {
  cached ??= parseBuiltinSkills()
  return cached
}

export function builtinSkillsForAgent(agentId: string): BuiltinSkillDefinition[] {
  return builtinSkills().filter((skill) => !skill.agents || skill.agents.includes(agentId))
}

export function builtinWorkflowSkills(): BuiltinSkillDefinition[] {
  const seen = new Set<string>()
  const out: BuiltinSkillDefinition[] = []
  for (const skill of builtinSkills()) {
    if (skill.kind !== 'workflow' || !skill.workflowId || seen.has(skill.workflowId)) continue
    seen.add(skill.workflowId)
    out.push(skill)
  }
  return out
}

export function builtinWorkflowSkill(workflowId: string): BuiltinSkillDefinition | null {
  return builtinWorkflowSkills().find((skill) => skill.workflowId === workflowId) ?? null
}

/** Role-owned built-in workflow definitions carried by built-in skills (ordered per owner) */
export function builtinAgentWorkflowsForVoice(voice: string): WorkflowDefinition[] {
  return builtinSkills()
    .filter((skill) => skill.agentWorkflow && (!skill.agents || skill.agents.includes(voice)))
    .sort((a, b) => a.agentWorkflowOrder - b.agentWorkflowOrder || a.dirName.localeCompare(b.dirName, 'en'))
    .map((skill) => skill.agentWorkflow!)
}