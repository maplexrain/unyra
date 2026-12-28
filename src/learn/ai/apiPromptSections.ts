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
import { INTERACTIVE_VISUAL_SUMMARY } from './interactiveCardGuide'

export interface ApiPromptParts {
  /** Fixed-plane quick reference (byte-identical across all execution voices, right after the shared base prefix) */
  fixed: string
  /** Non-fixed-plane quick reference + face annotation; empty string when no dedicated face */
  variable: string
}

/** Role-layer fixed tool quick reference: every role shares the same API face; parameter details are looked up on demand via __help */
export const ROLE_TOOL_CAPABILITIES_GUIDE = [
  '### Sandbox API quick reference (look up full parameters with `api.<group>.<api>.__help()`)',
  '- Top-level controls (`api.<name>`):',
  '  - `help()`: API overview',
  '  - `compact({ summary, tasks? })`: submit a context-handoff summary',
  '  - `fetch(url | { url } | urls[], { maxChars? })`: fetch a web page as Markdown (`web.fetch` alias; 5s default timeout)',
  '  - `see(url | "@files/<fileName>" | local path | base64 | { url?, base64?, mime?, name? } | { pdf?, page?, name? })`: view an image or a PDF page (attached to the next step)',
  '- `api.relay` (goal-level data hub, shared across roles and works of this goal): `put({ name, description?, tags?, data })` / `get(name | { name, field? })` / `update({ name, description?, tags?, data? })` / `has(name)` / `list({ tag?, q?, limit? })` / `logs({ name, limit? })` / `remove(name)`; every write keeps an audit log with a snapshot',
  '- `api.delivery` (delivery registration): `submit({ files?, sources? })` (rules in the delivery discipline below)',
  '- `api.web` (web): `fetch(url | { url })` (fetch a web page as Markdown); `search({ query, count?, contentMode? } | query, opts?)` (web search, snippets by default; use fetch for full text); `images({ query | url | image, maxImages?, attach? })` (find pictures and download them into the goal library — embed `@files/<fileName>`, never a remote URL)',
  '- `api.agent` (roster & own strategy): `list()` (registered agents); `strategies()` (your role/work strategy classes, options and current selection); `setStrategy({ role?: { classId: optionId }, work?: { classId: optionId } }, description?)` (change your own strategy; posts an editable setting bubble so the user can adjust it)',
  '- `api.memory` (this Agent\'s memory): `list({ type? })` / `context({ scope? })` / `get(uuid)` / `create({ type, title, keys?, content })` / `update(uuid, patch)` / `delete(uuid, { confirm? })`; type is only work (this goal) or long (cross-goal); not injected automatically — read proactively when needed',
  '- `api.node` (data tree; read-only in this session): `list()` (current goal structure) / `get(id | path)` (read node and content) / `search(pattern, { flags?, kind? })` (regex search title, body, tags); create / update / delete are work-only — dispatch work to change the tree',
  '- `api.work` (work sessions): `list()` / `status(id)` / `create({ name? })` / `send({ id, refMessageIds?, text?, history?, replyMode?, forceRecycle? })` / `stop(id)` / `kill(id)`; `id` is the addressing key, `name` is display-only; pass `skill=<id>` in `text` when dispatching a skill from the injected skill index',
  '- `api.chat` (channel chat): `send({ channel, to?, cc?, mention?, text, title?, tags?, suggest?, messageId?, deliveryFrom?, attachments?, final?, silent?, replyMode?, interactive? })`; `interactive` is a free-form HTML card for user/group (see chat.send docs), not a second body; design it as an action surface — one decisive user action should complete the task or submit a complete action payload, not open a chain of questions; `access:"write"` adds `message.upload` / `uploadUrl` + `userInfo.setAvatar` and `web.images` / `files.download` for direct apply/choose; local images: `web.images` returns `@files/<fileName>` — use a static `<img src="@files/<fileName>">` or `message.asset(ref)` (data: URL), never a raw ref / object / custom `data-ref` assigned to `img.src`, and never a bare `@files/...` network URL; `tags` are short visible message labels (1–3 concise tags in the user\'s language, each ≤16 chars, no `#`, max 5); `suggest` is next-step suggestions in the user\'s voice (rules in `<channel_rules>`); long payloads go to `api.relay` / @files, and `text` carries only the entry name; attachments take images plus local video files (`@files/clip.mp4` as a `file`) — a video shows as a still frame with a progress bar in the bubble, plays muted on hover, and opens a preview window when clicked; remote URLs stay image-only; ' + INTERACTIVE_VISUAL_SUMMARY,
  '- `api.setting` (application settings): `list()` / `search(pattern)` (regex over module id, title, description and option fields) / `set(id, options, description?)`; look up the stable module id first, never guess ids or option keys',
  '',
  '### Delivery registration discipline',
  '- Keep the ledger truthful: files created / modified / deleted go into `files` one by one (`path` + `action`), and web pages actually used by the deliverable go into `sources` one by one (`title` + `http(s)` URL) — used means its definition / formula / data / wording went into the text or it settled a fact you were unsure of; a page you merely searched, opened, or skimmed is not a source. If there are no sources, pass `sources: []`: local-only creation and edits to your own documents belong here; fabricated URLs are rejected by the sandbox immediately.',
  '- Path format: `files[].path` is a real path only — `@docs/<nodeId>` for teaching documents and node-only artifacts without a local file (e.g. a `fileKind:"web"` source file node), `@files/<file>` / `@goal/<file>` or an absolute file path for files; no title paths, bare uuids, type suffixes, or `@workspace` / `@workspaces` aliases. Optional `files[].title` is display-only (never resolves the target; teaching docs resolve the node title automatically). The content browser chooses how to open a path when clicked.',
  '- Ledger granularity: the role ledger is per current turn; work delivery returns with `host.send({ delivery })`, and `deliveryFrom` forwards the full accumulated snapshot.',
].join('\n')

/** Low-frequency work groups rendered as a single line in the quick reference; full signatures stay in `api.<group>.__help()` */
export const COLLAPSED_WORK_GROUPS: readonly string[] = ['mcp', 'process', 'browser']

/** Non-obvious one-line notes kept in the compact work quick reference (everything else lives in `__help()`) */
const COMPACT_WORK_GROUP_NOTES: Readonly<Record<string, string>> = {
  core: '`ask` blocks on a user form (single / multiple / short / slider / dual_slider / upload; pick the type by answer shape); `fetch` = `web.fetch` alias; `see` attaches the image / PDF page to your next step',
  relay: 'all async (await); `get` returns `{ found, data }` (pass `field:"meta"` to read only description / tags / timestamps)',
  files: 'restricted aliases only (`@files/…`, granted dirs); see `<files_rules>`',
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
