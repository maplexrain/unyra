/**
 * The **api prompt** for a role: the role layer only has the fixed execution base
 * (node / memory / tmp / web / work / chat / agent / delivery / workflow + see / ask / fetch /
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
  '### Sandbox API quick reference (look up full parameters with `api.<group>.<api>.__help()`)',
  '- **Top-level controls (`api.<name>`)**:',
  '  - `help()`: API overview',
  '  - `compact({ summary, tasks? })`: submit a context-handoff summary',
  '  - `fetch(url | { url } | urls[], { maxChars? })`: fetch a web page as Markdown (`web.fetch` alias)',
  '  - `see(url | "moji:static/<uuid>" | local path | base64 | { url?, base64?, mime?, name? } | { pdf?, page?, name? })`: view an image or a PDF page (attached to the next step)',
  '- **`api.tmp` (node temporary variables)**: `set({ key, value, ttlMs? })` / `get(key)` / `has(key)` / `del(key)` / `list()` / `clear()`',
  '- **`api.delivery` (delivery registration)**: `submit({ files?, sources? })`; both may be empty arrays (local-only creation with no sources should pass `sources: []`, never invent URLs)',
  '- **`api.web` (web)**: `fetch(url | { url })` (fetch a web page as Markdown); `search({ query, count?, contentMode? } | query, opts?)` (web search, returns snippets by default; use fetch for full text)',
  '- **`api.agent` (roster)**: `list()` (list registered agents)',
  '- **`api.workflow` (read-only workflows)**: `list()` / `get(id)` (only parameters and todo templates of workflows owned by the current Agent entity; cannot execute; parameters with `default` may be omitted; when a workflow matches and the whole task can be delegated, send it to work via `api.work.send({ workflow })`)',
  '- **`api.memory` (this Agent\'s memory)**: `list({ type? })` / `context({ scope? })` / `get(uuid)` / `create({ type, title, keys?, content })` / `update(uuid, patch)` / `delete(uuid, { confirm? })`; type is only work (this goal) or long (cross-goal); memory is not injected into context automatically — read it proactively when needed',
  '- **`api.fileSpec` (content generation spec library; role sees the list only)**: `list()` (file types, extensions, suggested agent, one-line summary); `get(id)` / `validate(...)` are available only to work. Each spec\'s guide already includes the matching built-in workflow text (classroom / exam / superlab); check before writing and write back to the **same file**; on a file-content workflow instruction, call `api.workflow.get("file-content")` and forward it to the matching work with `api.work.send({ workflow })` — do not guess the spec or write files yourself',
  '- **`api.node` (data tree, **read-only in this session**)**: `list()` (current goal structure) / `get(id | path)` (read node and content) / `search(pattern, { flags?, kind? })` (regex search title, body, tags); create / update / delete are not open to the role — dispatch work to change the tree',
  '- **`api.work` (work sessions)**: `list()` / `status(id)` / `create({ name? })` / `send({ id, refMessageIds?, text?, workflow?, replyMode? })` / `stop(id)` / `kill(id)`; `id` is the addressing key, `name` is display-only',
  '- **`api.chat` (channel chat)**: `send({ channel, to?, cc?, mention?, text, title?, suggest?, messageId?, deliveryFrom?, attachments?, extra?, final?, silent?, replyMode? })`; `suggest` is next-step suggestions for the user (user voice, at most 4 items, each ≤60 characters, only on user / group messages; clicking one sends it back as a user message)',
  '- **`api.setting` (application settings)**: `list()` (registered setting modules with signature and current values) / `search(pattern)` (regex over module id, title, description and option fields) / `set(id, options, description?)`; find the stable module id first, then set: a setting bubble with the editable form is posted to the current chat channel and the change applies ~500 ms later; pass a short description of what you changed',
  '',
  '### Delivery registration discipline',
  '- **Keep the ledger truthful**: created / modified / deleted files go into `files` one by one (`path` + `action`), and web pages actually read go into `sources` one by one (`title` + `http(s)` URL). **If there are no sources, pass `sources: []`**: local-only creation and edits to your own documents belong here; fabricated URLs are rejected by the sandbox immediately.',
  '- **Path format**: `files[].path` is the **data-tree node path verbatim** (e.g. `Calculus/Limits`) or a **workspace path with extension**; never append `/teaching` or `/handout` suffixes (wrong suffixes cannot be opened).',
  '- **Ledger granularity**: the role ledger is per current turn; work delivery returns with `host.send({ delivery })`, and forwarding `deliveryFrom` gets the full accumulated snapshot.',
].join('\n')

/** Two work-layer api parts: fixed host/tmp/web + per-role derived non-fixed planes */
export function workApiPromptPartsFor(role: AgentProfileId): ApiPromptParts {
  const allow = workApiDocKeysFor(role)
  const doc = renderSplitApiDocumentation(allow, WORK_FIXED_PLANE, { variableConcise: true })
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
  return renderSplitApiDocumentation(keys, WORK_FIXED_PLANE, { variableConcise: true }).fixed
}

/**
 * The work capability face as seen by the role: lists only the planes and top-level functions
 * the work sandbox holds and the role does not. The point is not for the role to learn
 * signatures, but to know what work to dispatch and **not to call directly**.
 *
 * Same source as WORK_API_PLANES; tmp / host are work fixed planes, wait / see / ask / fetch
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
    '**These domain APIs are not in the role\'s sandbox**: the role only has `node.list / node.get / node.search` (read-only), `memory / tmp / web / work / chat / agent / delivery / workflow / setting` + top-level `see / fetch / compact` + `help`; fixed web access goes through `api.web.*` / `api.fetch`, and calling other domain methods directly will be rejected as "no such api" — only `api.work.create` / `api.work.send` may dispatch, never call directly. Work reports back with `api.host.send`.',
  ]
    .filter((part) => part !== '')
    .join('\n')
}