/**
 * **Shared prefix (P0)** hung on a goal-bound role system prompt.
 *
 * Selection discipline (finalized by the user): the APIs and workflows exposed in the
 * prompt depend on which ones that role actually holds — no extra groups are stuffed into
 * P0 for prefix caching. So P0 holds only what is verbatim true for every current role:
 * execution mechanism and sandbox discipline, general discipline, speaking style, role
 * collaboration, and channels. The compact procedure is a turn-level tail block
 * (`roleCompactionBlockFor`) appended at the end of the role prompt, not part of P0.
 *
 * The API cheat sheet is **not packed into P0**; it is split into two sections right after
 * P0:
 * - **fixed groups** (help + see / ask / fetch / compact + node / memory / tmp / web /
 *   work / chat / agent / delivery / workflow) are the intersection of all roles,
 *   byte-identical, so a cross-role prefix cache hits continuously from P0 through the end
 *   of the fixed group;
 * - **non-fixed groups** are rendered per the actual planes held in AGENT_API_PLANES
 *   (apiDocKeysFor); a group not held does not even appear in the index; the delivery
 *   discipline (DELIVERY_LEDGER_GUIDE) is appended after the held ones.
 *
 * Ordering discipline is unchanged: the more immutable, the further front — P0 and the
 * fixed group are byte-identical for the relevant role, dedicated capability planes
 * diverge by role, and variable additions come last. Changing any line here changes
 * every role's prompt prefix at once.
 */

import { AGENT_API_PLANES, WORK_API_PLANES, type AgentProfileId, type AgentVoice } from '../../agent/agentProfile'
import { AGENT_COMMON_GUIDE } from './agentCommonGuide'
import {
  ROLE_CHANNEL_GUIDE,
  ROLE_COMPACTION_GUIDE,
  ROLE_SPEAKING_STYLE,
  ROLE_WORK_GUIDE,
} from './roleWorkGuide'
import { promptBlock, type PromptAssemblyOptions } from './promptFrames'

/**
 * A voice's doc keys = **the groups it actually holds + the top-level functions allowed +
 * core display groups**. Rendering follows apiRegistry's allow view: blocks are trimmed by
 * group name, core top-level by bare function name (help is always present) — the prompt
 * cheat sheet and the runtime apiAllow are computed from the same division-of-labor plane
 * and can never fall out of sync.
 */
export function apiDocKeysFor(voice: AgentVoice): ReadonlySet<string> {
  const plane = AGENT_API_PLANES[voice]
  return new Set<string>([...plane.groups, ...plane.topLevel, 'core'])
}

/** Work doc keys: the work plane (host / tmp / domain groups) + allowed top level + core display groups */
export function workApiDocKeysFor(role: AgentProfileId): ReadonlySet<string> {
  const plane = WORK_API_PLANES[role]
  return new Set<string>([...plane.groups, ...plane.topLevel, 'core'])
}

/** Node path addressing view (rendered only for voices holding the api.node group, appended after the P1 cheat sheet) */
export const NODE_PATH_NOTE =
  "- path addressing: '' = current node; 'Calculus/Limits' = a title path in this goal; 'Calculus/Limits/Notes.md' = a file node; '#id' = a raw node id. If not found, the receipt lists candidates — fix it once from there."

/**
 * Universal shared prefix (P0-A): the absolute starting block of every agent's system
 * prompt (team roles, free chat, and external custom roles). **No concrete identity may
 * appear here** (team name, ranking, role name, responsibility routing — none): this
 * section is applied verbatim to external custom agents. Everything here is verbatim true
 * for all roles and never mentions an unreleased API group, so the cache hits for everyone
 * from token 0.
 */
export const ALL_AGENTS_COMMON_PREFIX = promptBlock('agent_common', AGENT_COMMON_GUIDE)

/**
 * Role-layer shared prefix in full (P0): every role's system prompt starts with it
 * (byte-identical).
 *
 * Block order (finalized 2026-12-02, cache order 2026-12-20): universal prefix -> **speaking
 * style** -> outbound collaboration -> channels. The compact procedure is a turn-level block
 * (`roleCompactionBlockFor`) appended at the very end of the role prompt, so toggling it on a
 * compact turn never invalidates the static shared prefix.
 *
 * Why speaking style sits before collaboration and still in P0: it is a byte-identical
 * section for all roles (tone, `---` expansion); putting it in P0 only lengthens the
 * shared prefix and widens cache hit coverage. Meanwhile work does not speak outbound, so
 * it does not go into `<agent_common>` (only execution discipline true for all agents
 * stays there).
 *
 * Right after P0 comes only the **fixed tool cheat sheet** (byte-identical for all roles),
 * then capability self-description and identity positioning; domain APIs, layout, syntax,
 * and workflow procedures enter the work prompt only, not the role (except the fixed
 * networking plane web / fetch).
 */
export const SHARED_AGENT_PREFIX = [
  ALL_AGENTS_COMMON_PREFIX,
  promptBlock('speaking_style', ROLE_SPEAKING_STYLE),
  promptBlock('collaboration_rules', ROLE_WORK_GUIDE),
  promptBlock('channel_rules', ROLE_CHANNEL_GUIDE),
]
  .filter(Boolean)
  .join('\n\n')

/**
 * `<compaction_rules>` tail block: appended at the end of the role prompt only on compact /
 * manual-compression turns (omitted options default to true for previews and tests).
 */
export function roleCompactionBlockFor(opts?: PromptAssemblyOptions): string {
  return opts?.compactTurn === false ? '' : promptBlock('compaction_rules', ROLE_COMPACTION_GUIDE)
}
