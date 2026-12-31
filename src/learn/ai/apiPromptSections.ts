/**
 * The **api prompt** for a role: the role layer only has the fixed execution base
 * (node / memory / relay / web / work / chat / agent / delivery + see / ask / fetch /
 * compact), plus a work capability summary (derived from WORK_API_PLANES, used only to judge
 * what work to dispatch).
 *
 * Domain APIs, syntax, and workflow rules all belong to the work layer (see workSystem): a role
 * only needs to know how to call `execute`, how to use work/chat, and what work **has**; the
 * concrete work signatures are not expanded in the role.
 */

import { WORK_API_PLANES, WORK_FIXED_PLANE, type AgentProfileId } from '../../agent/agentProfile'
import { renderSplitApiDocumentation } from '../../agent/sandbox/apiPromptDoc'
import { workApiDocKeysFor, NODE_PATH_NOTE } from './agentSharedPrefix'
import { DELIVERY_LEDGER_GUIDE } from './guides'
import { GROUP_LABEL_EN } from './myCapabilities'

export interface ApiPromptParts {
  /** Fixed-plane quick reference (byte-identical across all execution voices, right after the shared base prefix) */
  fixed: string
  /** Non-fixed-plane quick reference + face annotation; empty string when no dedicated face */
  variable: string
}

/** Role-layer fixed tool quick reference: every role shares the same API face; parameter details are looked up on demand via __help */
export const ROLE_TOOL_CAPABILITIES_GUIDE = [
  '### Sandbox API quick reference (full parameters: `api.<group>.<api>.__help()`)',
  '- Top-level (`api.<name>`): `help()`; `compact({ summary, tasks? })`; `fetch(url | { url } | urls[], { maxChars? })` (Markdown; `web.fetch` alias; 5s default timeout); `see(url | "@files/<fileName>" | local path | base64 | { url?, base64?, mime?, name? } | { pdf?, page?, name? })` (attach an image/PDF page to the next step).',
  '- `api.relay` (goal-level data hub): `put({ name, description?, tags?, data })` / `get(name | { name, field? })` / `update(...)` / `has(name)` / `list({ tag?, q?, limit? })` / `logs({ name, limit? })` / `remove(name)`; every write keeps an audit log.',
  '- `api.delivery` (delivery registration): `submit({ files?, sources? })` (rules below).',
  '- `api.web`: `fetch(url | { url })`; `search({ query, count?, contentMode? } | query, opts?)` (snippets by default); `images({ query | url | image, maxImages?, attach? })` (downloads into the goal library — embed `@files/<fileName>`, never a remote URL).',
  '- `api.agent`: `list()`; `strategies()`; `setStrategy({ role?: { classId: optionId }, work?: { classId: optionId } }, description?)`.',
  '- `api.memory`: `list({ type? })` / `context({ scope? })` / `get(uuid)` / `create({ type, title, keys?, content })` / `update(uuid, patch)` / `delete(uuid, { confirm? })`; type is `work` (this goal) or `long` (cross-goal); not injected automatically.',
  '- `api.node` (read-only here): `list()` / `get(id | path)` / `search(pattern, { flags?, kind? })`; create/update/delete are work-only — dispatch work.',
  '- `api.work`: `list()` / `status(id)` / `create({ name? })` / `send({ id, refMessageIds?, text?, history?, replyMode?, forceRecycle? })` / `stop(id)` / `kill(id)`; pass `skill=<id>` in `text` for skills from the index.',
  '- `api.chat`: `send({ channel, to?, cc?, mention?, text, title?, tags?, suggest?, messageId?, deliveryFrom?, attachments?, final?, silent?, replyMode?, interactive? })`; routing and interactive summary live in `<channel_rules>`; full fields: `api.chat.send.__help()`. Long payloads go to `api.relay` / @files, `text` carries only the entry name.',
  '- `api.setting`: `list()` / `search(pattern)` / `set(id, options, description?)`; look up the module id first, never guess.',
  '',
  '### Delivery registration discipline',
  '- Register what this turn delivered via `api.delivery.submit({ files?, sources? })`: `files` are real changed paths (`@docs/<nodeId>`, `@files/<file>` / `@goal/<file>` or absolute path) with `action` `created|updated|deleted`; title paths, bare uuids, type suffixes and `@workspaces/...` aliases are rejected. `sources` are external `http(s)` URLs actually used (definition/formula/data/wording), never merely searched/opened; `sources: []` when none. Never fabricate URLs.',
  '- The role ledger is per current turn; work returns its ledger with `host.send({ delivery })`, and `deliveryFrom` forwards that full snapshot. Exact fields: `api.delivery.submit.__help()`.',
].join('\n')

/** Low-frequency work groups rendered as a single line in the quick reference; full signatures stay in `api.<group>.__help()` */
export const COLLAPSED_WORK_GROUPS: readonly string[] = ['mcp', 'process', 'browser']

/** Non-obvious one-line notes kept in the compact work quick reference (everything else lives in `__help()`) */
const COMPACT_WORK_GROUP_NOTES: Readonly<Record<string, string>> = {
  core: '`ask` blocks on a user form (single / multiple / short / slider / dual_slider / upload; pick the type by answer shape); `fetch` = `web.fetch` alias; `see` attaches the image / PDF page to your next step',
  relay: 'all async (await); `get` returns `{ found, data }` (pass `field:"meta"` to read only description / tags / timestamps)',
  files: 'restricted aliases only (`@files/…`, granted dirs); path forms follow the active workspace rules',
  web: '`search` returns snippets by default (use `fetch` for full text); `fetch` has a 5s default timeout; `images` downloads pictures into the goal library — embed `@files/<fileName>`, never a remote URL. When you already cite a textbook section page, harvest it ({ url, query? }) instead of blind keyword search — search hits are mostly PDFs and get skipped',
  host: 'only outbound port; `kind`: delivery (default) | discuss | handoff; ledger rules in `<delivery_rules>`',
  node: '`create` / `update` need 1–3 tags; group topology via `help("group")`; path forms in `<files_rules>`',
  task: 'check `list()` first; flag each todo via `update`; `submit` once all are flagged',
  design: 'always `component.get(idOrTag)` before writing a component tag',
  setting: 'look up the module id via `list` / `search` first; never guess ids or option keys',
}

/** Two work-layer api parts: fixed host/relay/web + per-role derived non-fixed planes */
export function workApiPromptPartsFor(role: AgentProfileId): ApiPromptParts {
  const allow = workApiDocKeysFor(role)
  const doc = renderSplitApiDocumentation(allow, WORK_FIXED_PLANE, {
    compactSignatures: true,
    compactNotes: COMPACT_WORK_GROUP_NOTES,
    collapsedGroups: COLLAPSED_WORK_GROUPS,
  })
  const holds = (group: string): boolean => WORK_API_PLANES[role].groups.includes(group)

  const tail: string[] = []
  if (holds('node')) tail.push(NODE_PATH_NOTE)
  if (holds('delivery')) tail.push(DELIVERY_LEDGER_GUIDE)

  const tailText = tail.join('\n\n')
  if (doc.variable) return { fixed: doc.fixed, variable: doc.variable + (tailText ? '\n\n' + tailText : '') }
  return { fixed: tailText ? doc.fixed + '\n\n' + tailText : doc.fixed, variable: '' }
}

/**
 * Work execution base shared by all Agents: only the built-in API of WORK_FIXED_PLANE.
 * External agents do not inherit any role's domain planes; extra capabilities all come from the
 * profile's external config.
 */
export function sharedWorkApiPrompt(): string {
  const keys = new Set<string>([...WORK_FIXED_PLANE.groups, ...WORK_FIXED_PLANE.topLevel, 'core'])
  return renderSplitApiDocumentation(keys, WORK_FIXED_PLANE, {
    compactSignatures: true,
    compactNotes: COMPACT_WORK_GROUP_NOTES,
    collapsedGroups: COLLAPSED_WORK_GROUPS,
  }).fixed
}

/**
 * The work capability face as seen by the role: lists only the planes and top-level functions
 * the work sandbox holds and the role does not. The point is not for the role to learn
 * signatures, but to know what work to dispatch and **not to call directly**.
 *
 * Same source as WORK_API_PLANES; relay / host are work fixed planes, wait / see / ask / fetch
 * exist in both planes, and compact lives only in the role layer — work does not take compaction.
 */
export function workDelegationSectionFor(role: AgentProfileId): string {
  const plane = WORK_API_PLANES[role]
  const groups = plane.groups
    .filter((group) => !WORK_FIXED_PLANE.groups.includes(group))
    .map((group) => '`' + group + '` (' + (GROUP_LABEL_EN[group] ?? group) + ')')
  const tops = plane.topLevel
    .filter((name) => !WORK_FIXED_PLANE.topLevel.includes(name))
    .map((name) => '`' + name + '`')

  const surface = [
    groups.length ? 'Groups: ' + groups.join(', ') + '.' : '',
    tops.length ? 'Top-level functions: ' + tops.join(', ') + '.' : '',
  ]
    .filter(Boolean)
    .join('\n')

  return [
    '### What work can do (everything except `node.list / node.get / node.search` can only be delegated; the role cannot call it directly)',
    '',
    'Your work sandbox holds the following per the division of labor:',
    '',
    surface,
    '',
    'Look up methods on work with `api.<group>.__help()`; you only decide whether to dispatch and to which work.',
    '',
    'These domain APIs are not in the role\'s sandbox: the role only has `node.list / node.get / node.search` (read-only), `memory / relay / web / work / chat / agent / delivery / setting` + top-level `see / fetch / compact` + `help`; fixed web access goes through `api.web.*` / `api.fetch`, and calling other domain methods directly will be rejected as "no such api" — only `api.work.create` / `api.work.send` may dispatch, never call directly. Work reports back with `api.host.send`.',
  ]
    .filter((part) => part !== '')
    .join('\n')
}
