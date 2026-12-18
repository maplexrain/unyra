/**
 * The agent's **standalone settings** (per-agent profile) and **role division** (capability
 * surface allocation).
 *
 * Why a separate copy instead of top-level fields in AgentSettings: each config slice in settings
 * originally answered "how the super tutor runs" — but there is more than one role in the system,
 * each with its own name and avatar, its own api surface, its own workflows, its own model. These
 * "one copy per role" configs live in profiles: <role id> → AgentProfile.
 *
 * Storage follows AgentSettings (the agent section of setting.yaml,
 * users/{uid}/setting.yaml): same file, same lifecycle, same subscription (saveAgentSettings
 * broadcasts).
 *
 * Default semantics run throughout: **a field absent in the profile = follow the current state** —
 * name uses the default, model follows the global default, tier follows the global slider, api and
 * workflows follow the role division surface. Only fields the user explicitly changed are
 * persisted, so normalization strips empty shells (a profile with no custom field is not stored).
 */

import type { ReasoningEffort } from '../ai/types'
import { resolveGlobal, type AiSettings } from '../ai/settings'
import type { ResolvedProvider } from '../ai/client'
import type { AgentStrategySet } from './strategy'
import type { WorkflowDefinition } from './workflow/types'
import { loadAgentSettings, saveAgentSettings, type AgentSettings } from './settings'
import { t } from '../i18n'

/**
 * Role id (built-in team roles; AgentTeamMode in the interface is still the historical name):
 * - tutor: main speaker and coordinator (teaching dialogue, structure planning, profile), and
 *   also owns web research / browser operation and function-image repair (2026-12-04 user
 *   instruction: the researcher and fixer functions merged into the tutor);
 * - dispatcher: coordinator — **dispatches only, does not execute**; takes requirements, assigns,
 *   tracks progress, reports; the schedule it dispatches lands through its work. External
 *   workflows are assigned by the workflow dispatcher, per the global registry claim relation,
 *   straight to the receiving agent;
 * - examiner: paper authoring, grading, and wrong-question explanations;
 * - designer: video classroom and super lab;
 * - nvwa: create / modify / delete external agents per user instruction; touches only external
 *   agent config, no teaching, content, or dispatch.
 *
 * Retired researcher and fixer are mapped to tutor by LEGACY_VOICE_ALIAS: legacy data's voice
 * segment, fixed prompt, and baseRole still carry these two words.
 */
export type AgentProfileId = 'tutor' | 'dispatcher' | 'examiner' | 'designer' | 'nvwa'

/** Team roles attached to the goal */
export type AgentVoice = AgentProfileId

/** All roles attached to the goal (tutor first: legacy data with no voice field falls back to it; the dispatcher next — it is the task entry) */
export const AGENT_VOICES: readonly AgentVoice[] = ['tutor', 'dispatcher', 'examiner', 'designer', 'nvwa']

/**
 * The full built-in team role list (after role-work, one role per conversation, may carry several
 * works as needed). Order serves runtime traversal only; UI order see
 * components/learn/agent-team/agentRoster.
 */
export const AGENT_ROLE_IDS: readonly AgentProfileId[] = ['tutor', 'dispatcher', 'examiner', 'designer', 'nvwa']

/**
 * **Content-generation** marker: the voice that injects the **learner profile** (see
 * agent/userInfo) — content aimed at the learner only needs to fit this person; dispatch /
 * creation voices get the profile as noise. The writing strategy has moved to each Agent's own
 * profile strategy, no longer decided by this marker.
 */
export const CONTENT_VOICES: ReadonlySet<AgentVoice> = new Set(['tutor', 'examiner', 'designer'])

/**
 * **Legacy aliases** of retired voices: legacy data still carries their traces (voice segment of
 * deterministic session ids, the role line in fixed prompts, an external agent's baseRole); on
 * load they map to the current voice that took over the duty.
 * - grader → examiner (the grading officer merged into the paper author)
 * - researcher / fixer → tutor (2026-12-04 research and repair functions merged into the tutor)
 */
export const LEGACY_VOICE_ALIAS: Readonly<Record<string, AgentVoice>> = {
  grader: 'examiner',
  researcher: 'tutor',
  fixer: 'tutor',
}

/** Entity-attached dedicated prompt: not a file, persisted with the profile, injected by layer. */
export interface AgentPrompt {
  id: string
  name: string
  layer: 'role' | 'work'
  content: string
}

/** One agent's standalone settings. Default fields = follow the default / global, see the module top note */
/** Global API groups appended to the Agent (allowed only when not already on that layer's inherent surface) */
export interface AgentApiAddition {
  layer: 'role' | 'work'
  /** Api group name (api.<group>) */
  group: string
}

export interface AgentProfile {
  /** Display name override; blank / default = default name (free chat / tutor / problem-doing agent …) */
  name?: string
  /** Avatar id (AGENT_AVATARS directory); default = default avatar (each own little agent) */
  avatar?: string
  /** One-line bio; the roster subtitle shows it first, default = the registry's duty copy */
  bio?: string
  /** Entity-attached dedicated prompt (role / work layered); does not go through the prompt file library, editable and deletable any time */
  prompts?: AgentPrompt[]
  /** Legacy workflow allowlist; the new version replaced it with the entity's own workflows, kept for compatibility read only */
  workflows?: string[]
  /**
   * Workflow definitions this Agent registered itself. Workflows no longer enter a global registry
   * and have no claim relation: the definition travels with the entity; on load the dispatcher
   * builds a "workflow id → owning Agent" index.
   */
  workflowDefs?: WorkflowDefinition[]
  /** Global API groups appended beyond the inherent API surface (by role / work layer) */
  apiAdditions?: AgentApiAddition[]
  /**
   * Note: the MCP server list is **not in the profile** (criterion changed by user 2026-12-03) —
   * it lands in `agents/{id}/mcp.json`, see agent/mcpConfig and the `mcp` path in pathlist.
   */
  /**
   * This Agent's own strategies: one set of strategy classes each for the role layer and work
   * layer. The selected concrete strategy enters the system prompt when the matching layer
   * initializes; an Agent with no strategy shows no switch entry.
   */
  strategies?: AgentStrategySet
  /**
   * The external agent's base role: capability surface, prompt base, and built-in workflow surface
   * all reuse this built-in role. Default = tutor.
   */
  baseRole?: AgentVoice
  /** External-agent marker (built from agent.json in the user data directory, not part of the built-in roster) */
  external?: boolean
  /** Provider override (providers' id); default = follow the global default */
  providerId?: string
  /** Model override (must belong to the active provider, otherwise falls back to that provider's default model) */
  model?: string
  /** Thinking tier override; default = follow the global slider (the single app-wide one) */
  effort?: ReasoningEffort
}

/**
 * Avatar directory: id → display name. The visual mapping lives on the components side
 * (agentAvatars.tsx: little-agent image + lucide icon); here we keep plain data. The little-agent
 * is the built-in role's existing default image; the icon set is the alternative in settings.
 */
export const AGENT_AVATARS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'turtle-tutor', label: '导师龟' },
  { id: 'turtle-dispatcher', label: '助理龟' },
  { id: 'turtle-examiner', label: '做题龟' },
  { id: 'turtle-designer', label: '设计龟' },
  { id: 'nvwa', label: '女娲龟' },
  { id: 'chat', label: '对话气泡' },
  { id: 'grad', label: '导师帽' },
  { id: 'bot', label: '机器人' },
  { id: 'book', label: '书本' },
  { id: 'flask', label: '实验瓶' },
  { id: 'compass', label: '指南针' },
  { id: 'spark', label: '灵感' },
  { id: 'brain', label: '思维' },
  { id: 'wrench', label: '扳手' },
  { id: 'palette', label: '调色盘' },
  { id: 'route', label: '路线' },
]

/** Default display name (the default address for each built-in role) */
export const DEFAULT_AGENT_NAME: Record<AgentProfileId, string> = {
  tutor: '导师龟',
  dispatcher: '助理龟',
  examiner: '做题龟',
  designer: '设计龟',
  nvwa: '女娲龟',
}
export const DEFAULT_AGENT_AVATAR: Record<AgentProfileId, string> = {
  tutor: 'turtle-tutor',
  dispatcher: 'turtle-dispatcher',
  examiner: 'turtle-examiner',
  designer: 'turtle-designer',
  nvwa: 'nvwa',
}

/** Built-in agent bio (shared by the read-only settings page, roster subtitle, and api.agent.list) */
export const DEFAULT_AGENT_BIO: Record<AgentProfileId, string> = {
  tutor: 'Lead instructor and coordinator of the learning thread: carries the learning goal, teaches, triages requests, then dispatches to the right work; web research, browser operation, and function plot repair are yours too.',
  dispatcher: 'AssistantTurtle: takes requests, dispatches, tracks progress, reports truthfully, and arranges schedule reminders for dispatched work; does not produce content. External workflows go directly to the claiming agent.',
  examiner: 'Exam writing, grading, and wrong-answer explanations: schedules practice by goal progress and targets weak points with repeated practice.',
  designer: 'Video classrooms and super documents (super labs): turns abstract knowledge into continuously playable, observable courseware and experiments.',
  nvwa: 'Creation and transformation: creates, modifies, and deletes external agents per user instructions; manages their identity, prompts, API, and workflows. Touches only external agents, never the built-in team.',
}

/** One built-in agent's effective bio: the legacy data's bio wins, otherwise the default bio */
export function bioOf(profile: AgentProfile | undefined, agentId: AgentProfileId): string {
  return profile?.bio?.trim() || DEFAULT_AGENT_BIO[agentId]
}

/* ---------- team division: api capability surface ---------- */

/**
 * **The work layer's domain capability surface**: the role only handles communication, dispatch,
 * and fixed web access; other domain execution capability sinks to work. The original division
 * table is kept here as the input to `workPlaneOfRole`; the role's own `AGENT_API_PLANES` no
 * longer reads it (the role fixed node read-only + tmp/web/work/chat/agent/delivery +
 * see/ask/fetch/compact). Work's fixed surface has no compact: a full context can only be retired
 * and replaced, not compacted in the work layer.
 *
 * Allocation principle:
 * - **see / ask are fixed base capability for everyone** (both role and work): viewing images
 *   and collecting answers structurally are not cut by duty; delivery goes to the role only, the
 *   work's delivery ledger goes back with `host.send({ delivery })`;
 * - Domain groups go only to the matching work (exam → paper authoring, classroom → design,
 *   browser → web research and page operation, schedule → coordinator, process → the work the
 *   tutor dispatches) — duty split is capability-surface split;
 * - **web (search / fetch) and the top-level fetch are the fixed web-access surface for
 *   everyone**: each role's own work can look up materials and read originals directly;
 * - Temp variables (tmp) and the role-returning host are also fixed items.
 */
export interface AgentApiPlane {
  /** Api group shown in the docs and settings page ('core' is doc display only; at runtime the running topLevel + group name) */
  groups: readonly string[]
  /** Top-level functions allowed at runtime (core group members are reconciled by bare function name at runtime, see sandbox/execute) */
  topLevel: readonly string[]
}

/** Domain-work common top-level primitives: wait, form, chime; the work layer does not do context compaction */
const CORE_TOP_LEVEL_ALL = ['pathlist', 'wait', 'ask', 'tiktok'] as const
/** Fixed web-access surface for everyone: fetch (alias of web.fetch) and see images, held by all works */
const CORE_TOP_LEVEL_WEB = [...CORE_TOP_LEVEL_ALL, 'fetch', 'see'] as const

export const WORK_DOMAIN_PLANES: Record<AgentVoice, AgentApiPlane> = {
  tutor: {
    groups: [
      'node', 'tmp', 'userInfo', 'method',
      'delivery', 'ui',
      'files', 'process', 'work', 'chat', 'design', 'web',
      // 2026-12-04: the researcher's browser-operation surface merged into the tutor (web research goes through web, page operation through browser)
      'browser',
    ],
    // web / fetch is the fixed web-access surface for everyone
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  dispatcher: {
    // The work dispatched by the coordinator: can look up the goal structure on the spot, schedule, run concrete execution; has no own communication channel
    groups: ['tmp', 'node', 'schedule', 'work', 'chat', 'web'],
    // Must ask to clarify before dispatching; must chime to remind before delivery
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  examiner: {
    groups: [
      'node', 'exam', 'tmp', 'userInfo',
      'delivery', 'web', 'ui', 'files', 'work', 'chat', 'design',
    ],
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  designer: {
    groups: ['node', 'tmp', 'method', 'delivery', 'classroom', 'work', 'chat', 'design', 'web'],
    // web / fetch fixed for everyone; classroom and lab domain capability still only in design / classroom
    topLevel: CORE_TOP_LEVEL_WEB,
  },
  nvwa: {
    // The creation agent's work: actually executes external agent create / modify / delete; the role only dispatches
    groups: ['tmp', 'agentAdmin', 'work', 'chat', 'web'],
    topLevel: CORE_TOP_LEVEL_WEB,
  },
}

/**
 * Role-layer capability surface: all built-in roles keep only the fixed surface needed for
 * "external communication + internal dispatch + fixed web access". Apart from the fixed web
 * group, domain groups (exam / classroom / browser / files …) appear only on the work surface;
 * node enters the role fixed surface only as read-only list / get / search (view the tree, read a
 * node, search by regex; writes still live in work).
 * **see / compact / fetch are fixed base capability for everyone**; `ask` is no longer on the
 * role surface (2026-12-02 architecture optimization): the foreground layer is "consciousness",
 * not blocked on a form; when user sign-off is needed, dispatch a work and use the work's ask,
 * the role's loop does not wait for the answer. `help` is always present, added separately at
 * render; `agent` offers only a read-only roster.
 */
export const ROLE_FIXED_GROUPS = ['node', 'memory', 'tmp', 'web', 'work', 'chat', 'agent', 'delivery', 'workflow', 'fileSpec', 'setting', 'agentSchedule'] as const
/** Role fixed top-level: context-compaction handoff + everyone's base capability see / fetch (ask moved to the work layer) */
export const ROLE_FIXED_TOP_LEVEL = ['see', 'compact', 'fetch'] as const

/** The role's node group is read-only: view the tree, view a single node, search nodes by regex, cannot change structure or body */
export const ROLE_NODE_READONLY_METHODS = ['list', 'get', 'search'] as const

const ROLE_API_PLANE: AgentApiPlane = {
  groups: ROLE_FIXED_GROUPS,
  topLevel: ROLE_FIXED_TOP_LEVEL,
}

/** The nvwa role surface: like all roles, only the fixed collaboration surface; the external-agent management surface is in work */
const NVWA_API_PLANE: AgentApiPlane = ROLE_API_PLANE

export const AGENT_API_PLANES: Record<AgentVoice, AgentApiPlane> = {
  tutor: ROLE_API_PLANE,
  dispatcher: ROLE_API_PLANE,
  examiner: ROLE_API_PLANE,
  designer: ROLE_API_PLANE,
  nvwa: NVWA_API_PLANE,
}

/**
 * Runtime apiAllow (the sandbox/execute channel reconciles by the first segment of `api.<name>`):
 * the role's group names + allowed top-level function names. 'core' is a doc display group only;
 * at runtime there is no api.core.*, so it does not enter the list.
 *
 * additions are API groups the entity appends beyond the inherent surface (see
 * AgentProfile.apiAdditions): effective only on the current layer, and do not change the inherent
 * surface itself.
 */
export function agentRuntimeApiAllow(voice: AgentVoice, additions?: readonly string[]): string[] {
  return [
    ...AGENT_API_PLANES[voice].groups.filter((g) => g !== 'core'),
    ...AGENT_API_PLANES[voice].topLevel,
    ...(additions ?? []).filter((g) => g && g !== 'core'),
  ].filter((name, index, all) => all.indexOf(name) === index)
}

/** The role's in-group method whitelist: node read-only; fileSpec only gives the list, detailed spec stays in work */
export function agentRuntimeApiMethods(voice: AgentVoice): Record<string, string[]> {
  const allow: Record<string, string[]> = {}
  if (AGENT_API_PLANES[voice].groups.includes('node')) allow.node = [...ROLE_NODE_READONLY_METHODS]
  if (AGENT_API_PLANES[voice].groups.includes('fileSpec')) allow.fileSpec = ['list']
  return allow
}

/**
 * The work layer's domain surface: derived from the role's domain groups, removing role-only /
 * human-interaction / approval classes, and adding host, the work's only external channel.
 *
 * Work does not face the user directly: ask borrows the owning role's identity to land in the
 * matching channel's bubble; it hands back to the role via host.send, and the role decides how to
 * speak to the user.
 */
const WORK_EXCLUDED_GROUPS: ReadonlySet<string> = new Set(['work', 'chat', 'ui', 'delivery', 'agentSchedule'])
const WORK_EXCLUDED_TOP_LEVEL: ReadonlySet<string> = new Set(['tiktok'])

export function workPlaneOfRole(voice: AgentVoice): AgentApiPlane {
  const role = WORK_DOMAIN_PLANES[voice]
  const groups = role.groups.filter((g) => !WORK_EXCLUDED_GROUPS.has(g))
  if (!groups.includes('tmp')) groups.unshift('tmp')
  // task is the work's fixed execution surface: every work can build a list, record todos, submit
  if (!groups.includes('task')) groups.unshift('task')
  // Work no longer registers delivery separately: the delivery comes back to the role together with host.send.
  if (!groups.includes('host')) groups.push('host')
  // Fixed web-access surface: web / fetch held by everyone, not cut by role division.
  if (!groups.includes('web')) groups.unshift('web')
  // Files and process are work's hands and feet (user 2026-12-03): held by every agent's work,
  // no longer cut by role division; a skill's body / references / scripts all rely on these two groups to read and run.
  // workflow is the **read-only procedure surface**: when work executes the learning route / teaching document dispatched by the role it needs
  // to read the parameters and todo template itself via `workflow.get(id)`, not rely only on the role's restatement.
  for (const group of ['userInfo', 'files', 'process', 'mcp', 'fileSpec', 'workflow', 'setting'] as const) {
    if (!groups.includes(group)) groups.push(group)
  }
  const topLevel = role.topLevel.filter((n) => !WORK_EXCLUDED_TOP_LEVEL.has(n))
  // Fixed base capability for everyone: wait, ask, see, fetch the web. Work does not get compact — full can only be retired and replaced.
  for (const name of ['pathlist', 'wait', 'ask', 'see', 'fetch'] as const) {
    if (!topLevel.includes(name)) topLevel.push(name)
  }
  return { groups, topLevel }
}

export const WORK_API_PLANES: Record<AgentProfileId, AgentApiPlane> = {
  tutor: workPlaneOfRole('tutor'),
  dispatcher: workPlaneOfRole('dispatcher'),
  examiner: workPlaneOfRole('examiner'),
  designer: workPlaneOfRole('designer'),
  nvwa: workPlaneOfRole('nvwa'),
}

/**
 * Work layer fixed groups (**held by every agent**): temp variables + fixed web access + the
 * role-returning channel + files / process / MCP three hands (a skill's body, references, and
 * scripts all rely on them) + read-only learner profile (the userInfo.get in workflow todos no
 * longer falls empty).
 * Fixed top-level: path roster + wait, ask, see, fetch the web.
 */
export const WORK_FIXED_PLANE: AgentApiPlane = {
  groups: ['userInfo', 'tmp', 'web', 'task', 'host', 'files', 'process', 'mcp', 'fileSpec', 'workflow', 'setting'],
  topLevel: ['pathlist', 'wait', 'ask', 'see', 'fetch'],
}

/** Work runtime apiAllow: this role's work surface + entity-appended work-layer API groups */
export function workRuntimeApiAllow(
  role: AgentProfileId,
  additions?: readonly string[],
  opts?: { sharedOnly?: boolean },
): string[] {
  const plane = opts?.sharedOnly ? WORK_FIXED_PLANE : WORK_API_PLANES[role]
  return [...plane.groups.filter((g) => g !== 'core'), ...plane.topLevel, ...(additions ?? []).filter((g) => g && g !== 'core' && g !== 'agentSchedule')]
    .filter((name, index, all) => all.indexOf(name) === index)
}

/* ---------- workflow surface (the role can still trigger; work executes only when the role dispatches) ---------- */

/**
 * **Fixed capability surface**: the api groups and top-level functions held **bit for bit by every
 * goal-attached role** (intersection of AGENT_API_PLANES). It is the single criterion for the
 * "fixed group / non-fixed group" split line; the settings page's execute list and the system
 * prompt's api quick reference both take it from here:
 * - Fixed group = role collaboration base (tmp / work / chat / agent / delivery) + fixed web
 *   access (web / fetch) + execution control everyone has (see / compact; ask moved to the work
 *   layer, help is always present and added separately at render, not counted as an intersection
 *   member);
 * - Non-fixed group = the rest of the domains allocated by duty (node / exam / classroom / browser
 *   …).
 *
 * The reason for **intersection rather than a hand-written constant**: whenever someone's
 * capability surface grows or shrinks later (e.g. adding ask to designer), the fixed group's
 * definition follows "held by everyone" automatically, avoiding the false criterion where the
 * settings page says fixed but runtime did not actually grant it.
 */
export const FIXED_API_PLANE: AgentApiPlane = {
  groups: intersectPlaneField('groups'),
  topLevel: intersectPlaneField('topLevel'),
}

function intersectPlaneField(field: 'groups' | 'topLevel'): readonly string[] {
  const first = AGENT_API_PLANES[AGENT_VOICES[0]][field]
  return first.filter((name) => AGENT_VOICES.every((voice) => AGENT_API_PLANES[voice][field].includes(name)))
}

/** A role's held **non-fixed groups** (surface minus fixed groups, keeping AGENT_API_PLANES declaration order) */
export function variableApiGroupsOf(voice: AgentVoice): string[] {
  return AGENT_API_PLANES[voice].groups.filter((g) => !FIXED_API_PLANE.groups.includes(g))
}

/** A role's **non-fixed top-level functions** (help always present, not listed; the rest minus fixed members) */
export function variableTopLevelOf(voice: AgentVoice): string[] {
  return AGENT_API_PLANES[voice].topLevel.filter((name) => !FIXED_API_PLANE.topLevel.includes(name))
}

/** The non-fixed groups of a work a role may dispatch (work surface minus work fixed groups) */
export function variableWorkGroupsOf(role: AgentProfileId): string[] {
  return WORK_API_PLANES[role].groups.filter((g) => !WORK_FIXED_PLANE.groups.includes(g))
}

/** The non-fixed top-level functions of a work a role may dispatch (help always present, not listed) */
export function variableWorkTopLevelOf(role: AgentProfileId): string[] {
  return WORK_API_PLANES[role].topLevel.filter((name) => !WORK_FIXED_PLANE.topLevel.includes(name))
}

/* ---------- team division: workflow surface ---------- */

/**
 * The **built-in** workflows each role can fixed-receive (read-only in settings, no add/delete).
 * Criterion: these are each role's **procedure surface** — receiving work the workflow
 * dispatcher sends in by claim relation and doing it per procedure; no longer a trigger entry:
 * - Tutor: teaching main line (open lecture / structure planning / guided reading / gloss) +
 *   browser operation + image repair;
 * - Examiner: paper authoring and grading; designer: courseware and lab;
 * - The dispatcher has no execution surface (its work mainly goes through dispatching work), only
 *   compact.
 * compact is held by everyone: auto-compaction is not per role, long sessions all need to hand
 * off.
 */
export const AGENT_WORKFLOW_PLANES: Record<AgentVoice, readonly string[]> = {
  tutor: ['teach-node', 'outline', 'explain', 'browser-use', 'plot-fix', 'compact'],
  dispatcher: ['compact'],
  examiner: ['exam', 'exam-grade', 'file-content', 'compact'],
  designer: ['classroom', 'superlab', 'file-content', 'compact'],
  nvwa: ['compact'],
}

/** The workflow authorization surface: builtin = voice fixed surface; registered = registry entry (null = all available) */
export interface AgentWfGrant {
  builtin: ReadonlySet<string>
  registered: ReadonlySet<string> | null
}

/** Only the tutor manages registered workflows (teaching orchestration is the tutor's job; the settings whitelist makes sense only for the tutor) */
export function agentWfGrant(settings: AgentSettings, voice: AgentVoice): AgentWfGrant {
  const list = settings.profiles?.[voice]?.workflows
  return {
    builtin: new Set(AGENT_WORKFLOW_PLANES[voice]),
    registered: voice === 'tutor' ? wfAllowOf(list) : new Set<string>(),
  }
}

/**
 * Compatibility note for the old workflow entry.
 *
 * Real external triggering now goes through `learn/roleWork/workflowDispatch`, assigned by the
 * global registry claim relation; the dispatcher only dispatches, does not execute, and is no
 * longer the workflow-round receiver. compact is the exception: compaction is a maintenance
 * operation on the current session, not through the dispatcher.
 */
function wfAllowOf(list: string[] | undefined): ReadonlySet<string> | null {
  if (!list) return null
  return new Set(list.map((w) => w.trim().toLowerCase()).filter(Boolean))
}

/** Display name: the profile's non-empty name wins, otherwise the default name (role orchestration / channel address both go through here) */
export function agentNameOf(profile: AgentProfile | undefined, id: string): string {
  const v = profile?.name?.trim()
  return v || defaultAgentNameOf(id)
}

/** Fallback validation for the avatar id: anything unrecognized falls back to the default avatar */
export function agentAvatarIdOf(profile: AgentProfile | undefined, id: string): string {
  const v = profile?.avatar?.trim()
  if (v && AGENT_AVATARS.some((a) => a.id === v)) return v
  return isBuiltinAgentId(id) ? DEFAULT_AGENT_AVATAR[id] : 'bot'
}

/* ---------- read / write ---------- */

export function profileOf(settings: AgentSettings, id: string): AgentProfile {
  return settings.profiles?.[id] ?? {}
}

/**
 * Merge one agent's profile (an undefined field in the patch = clear that override). When all
 * fields are cleared, the whole entry is deleted, no empty shells accumulating in the settings
 * file.
 */
export function updateAgentProfile(id: string, patch: Partial<AgentProfile>): void {
  const cur = loadAgentSettings()
  const next: AgentProfile = { ...cur.profiles?.[id], ...patch }
  const hasAny = Object.values(next).some((v) => v !== undefined)
  const profiles: Record<string, AgentProfile> = { ...(cur.profiles ?? {}) }
  if (hasAny) profiles[id] = next
  else delete profiles[id]
  saveAgentSettings({ ...cur, profiles })
}

/**
 * Restore the whole entry to default (delete all this agent's overrides).
 *
 * **The external agent's base must be kept**: `external` and `baseRole` are not "settings the
 * user changed", but the very way it exists as an external agent (capability surface / prompt base
 * both follow baseRole). If restore-default wiped these two too, it would regress from "external
 * agent" to a profile with no origin — the single-agent settings page's "restore default" button
 * therefore clears overrides only, not the base.
 */
export function resetAgentProfile(id: string): void {
  const cur = loadAgentSettings()
  const old = cur.profiles?.[id]
  if (!old) return
  const profiles: Record<string, AgentProfile> = { ...(cur.profiles ?? {}) }
  const base: AgentProfile = {
    ...(old.external ? { external: true } : {}),
    ...(old.baseRole ? { baseRole: old.baseRole } : {}),
  }
  if (Object.keys(base).length) profiles[id] = base
  else delete profiles[id]
  saveAgentSettings({ ...cur, profiles })
}

/* ---------- runtime resolution ---------- */

/**
 * Model selection resolution for one conversation round: layer the profile override on top of the
 * global default. Provider missing / unconfigured falls back to the global default; model not
 * belonging to the active provider falls back to that provider's default model; tier defaults to
 * the global slider (the single app-wide tier truth, see learn/effortGuard).
 */
export function resolveAgentGlobal(
  settings: AiSettings,
  profile: AgentProfile,
): { provider: ResolvedProvider; model: string; effort: ReasoningEffort } {
  const g = resolveGlobal(settings, {
    providerId: profile.providerId?.trim() || undefined,
    model: profile.model?.trim() || undefined,
  })
  return { ...g, effort: profile.effort ?? g.effort }
}

/**
 * The sandbox base for chat-only roles: work / chat / agent / tmp / web, plus top-level
 * compact / fetch; schedule and other domain capability live in work.
 * The capability surface is likewise fixed by architecture, not addable or removable.
 */
/** Built-in role roster judgment (external agents are not here) */
export function isBuiltinAgentId(id: string): id is AgentProfileId {
  return (AGENT_ROLE_IDS as readonly string[]).includes(id)
}

/**
 * The external agent's base role: capability surface, prompt, and built-in workflows all reuse
 * this built-in role. Currently external agents uniformly base on tutor; legacy data without
 * baseRole also falls to tutor.
 */
export function baseVoiceOfAgent(id: string, profile: AgentProfile | undefined): AgentVoice {
  if (isBuiltinAgentId(id)) return id
  const base = profile?.baseRole
  return base && (AGENT_VOICES as readonly string[]).includes(base) ? base : 'tutor'
}

/** API groups a layer appends: accept only non-empty groups not already on that layer's inherent surface */
export function apiAdditionsOf(profile: AgentProfile | undefined, layer: 'role' | 'work'): string[] {
  const out: string[] = []
  for (const item of profile?.apiAdditions ?? []) {
    if (!item || item.layer !== layer) continue
    const group = String(item.group ?? '').trim()
    if (!group || group === 'core' || out.includes(group)) continue
    out.push(group)
  }
  return out
}

/** Default-name fallback: an external agent has no built-in default name, use the id directly */
export function defaultAgentNameOf(id: string): string {
  return isBuiltinAgentId(id) ? t(DEFAULT_AGENT_NAME[id]) : id
}
