/**
 * Rendering of the fixed / non-fixed groups for the **execute api quick reference** in the
 * system prompt (projected from apiRegistry, no hand-copied list).
 *
 * Why split two segments:
 * 1. **Fixed groups** are the execution base every mounted goal role has bit for bit
 *    (role-layer help + see / ask / fetch / compact + relay / web / work / chat / agent /
 *    delivery; work layer has no compact). The content is role-independent and byte-identical
 *    — placed after the shared base prefix, the cross-role cache prefix can hit from P0 all
 *    the way to the end of the fixed group; the settings page also lists it separately as
 *    "fixed group".
 * 2. **Non-fixed groups** are domains each role gets by architecture division (node / exam /
 *    classroom / browser …); only actually held groups are rendered, and an unheld group does
 *    not even appear in the index (same criterion as the runtime apiAllow in the prompt).
 *
 * The fixed group lists only "signature + one-line purpose"; group usage, trap, and index
 * are left to the shared prefix and __help(), avoiding duplication with ROLE_WORK_GUIDE /
 * ROLE_CHANNEL_GUIDE. The non-fixed group defaults to the same tier (when the caller passes
 * `variableConcise`); a full boundary is looked up in `__help()`, rather than rendering the
 * group intro and group block twice each.
 */

import { exposedGroups, renderCompactApiHeader, type ApiGroupDoc } from './apiRegistry'

/** Split criterion for the fixed capability plane (from FIXED_API_PLANE in agent/agentProfile) */
export interface ApiPlaneSplit {
  /** Group keys held by everyone (e.g. relay / team) */
  groups: readonly string[]
  /** core top-level function names held by everyone (e.g. wait; compact is role-only); help is always present and need not be listed */
  topLevel: readonly string[]
}

export interface SplitApiDoc {
  /** Fixed group: shared by all roles, byte-identical */
  fixed: string
  /** Non-fixed group: specific to this role; empty string when there is no specific plane */
  variable: string
}

/** Top-level functions always present in the core group (a help lookup must not be blocked by any trimming) */
const ALWAYS_CORE = 'help'

/**
 * Split one voice's quick reference into fixed / non-fixed two segments.
 * allow is the criterion from apiDocKeysFor(voice): held group keys + core top-level function
 * names + 'core'.
 */
export interface QuickRefRenderOptions {
  /** Non-fixed groups keep only signature + first-sentence purpose (without group usage / traps) */
  variableConcise?: boolean
  /** Low-frequency groups rendered as one line with an `__help()` pointer */
  collapsedGroups?: readonly string[]
  /**
   * Compact signature mode (work quick reference): one line per group — `sig | sig | ...` without
   * the repeated `api.<group>.` prefix and without per-method prose summaries; only signatures plus
   * optional group notes (`__help()` still carries full descriptions, returns, and traps).
   */
  compactSignatures?: boolean
  /** Optional one-line note appended to a compact group line, keyed by group key */
  compactNotes?: Readonly<Record<string, string>>
}

export function renderSplitApiDocumentation(
  allow: ReadonlySet<string>,
  split: ApiPlaneSplit,
  options: QuickRefRenderOptions = {},
): SplitApiDoc {
  const groups = exposedGroups()
  const core = groups.find((g) => g.key === 'core')
  const collapsed = new Set(options.collapsedGroups ?? [])
  const block = (g: ApiGroupDoc, members?: ReadonlySet<string>, concise = false): string =>
    collapsed.has(g.key)
      ? renderCollapsedGroupBlock(g)
      : options.compactSignatures
        ? renderCompactSignatureGroupBlock(g, members, options.compactNotes)
        : renderGroupBlock(g, members, concise)

  /* ---------- fixed group ---------- */
  // Intersection members theoretically everyone has; still pass them through allow, to avoid rendering a group "promised but not given" if the capability plane changes later
  const fixedTop = new Set<string>(
    [ALWAYS_CORE, ...split.topLevel].filter((name) => name === ALWAYS_CORE || allow.has(name)),
  )
  const fixedKeys = split.groups.filter((key) => allow.has(key))
  const fixedGroups = groups.filter((g) => g.key !== 'core' && fixedKeys.includes(g.key))
  const fixedBlocks = [
    core ? block(core, fixedTop, true) : '',
    ...fixedGroups.map((g) => block(g, undefined, true)),
  ]
    .filter(Boolean)
    .join('\n\n')

  /* ---------- non-fixed group ---------- */
  // allow mixes group names and top-level function names: only core group members count as "non-fixed top-level", and fixed members and help are excluded
  const coreNames = new Set((core?.apis ?? []).map((api) => api.name))
  const variableTop = new Set(
    [...allow].filter((name) => coreNames.has(name) && !fixedTop.has(name)),
  )
  const variableGroups = groups.filter(
    (g) => g.key !== 'core' && allow.has(g.key) && !split.groups.includes(g.key),
  )
  const variableBlocks = [
    core && variableTop.size ? block(core, variableTop, options.variableConcise) : '',
    ...variableGroups.map((g) => block(g, undefined, options.variableConcise)),
  ]
    .filter(Boolean)
    .join('\n\n')

  const fixed = [
    renderCompactApiHeader(),
    '',
    '### Fixed groups (held by every work layer)',
    'Role-specific groups, such as `api.node`, are listed under "Non-fixed groups" below when enabled for this work.',
    '',
    fixedBlocks,
  ]
    .filter((part) => part !== '')
    .join('\n\n')

  const variable = variableBlocks
    ? ['### Non-fixed groups (specific to this role)', variableBlocks].join('\n\n')
    : ''

  return { fixed, variable }
}

/** Same format as apiRegistry.renderCompactApiGroupBlocks; when members is given, only those members are rendered */
function renderGroupBlock(group: ApiGroupDoc, members?: ReadonlySet<string>, concise = false): string {
  const apis = members ? group.apis.filter((api) => members.has(api.name)) : group.apis
  if (!apis.length) return ''
  const lines = [
    (group.key === 'core' ? '#### Top-level functions (api.<name>)' : '#### api.' + group.key) + ' — ' + group.label,
  ]
  if (!concise && group.usage.trim()) lines.push(group.usage.trim())
  for (const api of apis) {
    const summary = concise ? promptSummary(api.summary) : api.summary
    const signature = group.key === 'core' ? api.signature : `api.${api.signature}`
    lines.push('- `' + signature + '` — ' + summary + (!concise && api.trap ? '. ' + api.trap : ''))
  }
  return lines.join('\n')
}

/**
 * Compact signature block: one line per group (`sig | sig | ...`), dropping the repeated
 * `api.<group>.` prefix and the per-method prose. Only non-obvious notes survive via
 * `compactNotes`; everything else stays available through `api.<group>.__help()`.
 */
function renderCompactSignatureGroupBlock(
  group: ApiGroupDoc,
  members: ReadonlySet<string> | undefined,
  notes?: Readonly<Record<string, string>>,
): string {
  const apis = members ? group.apis.filter((api) => members.has(api.name)) : group.apis
  if (!apis.length) return ''
  const header =
    (group.key === 'core' ? '#### Top-level functions (api.<name>)' : '#### api.' + group.key) + ' — ' + group.label
  const prefix = group.key === 'core' ? '' : group.key + '.'
  const sigs = apis.map((api) => {
    const sig = prefix && api.signature.startsWith(prefix) ? api.signature.slice(prefix.length) : api.signature
    return '`' + sig + '`'
  })
  const note = notes?.[group.key]
  return [header, '- ' + sigs.join(' | ') + (note ? ' — ' + note : '')].join('\n')
}

/** Low-frequency groups collapse to one line; the full signature list stays available via `api.<group>.__help()` */
function renderCollapsedGroupBlock(group: ApiGroupDoc): string {
  const lines = ['#### api.' + group.key + ' — ' + group.label]
  if (group.usage.trim()) lines.push(group.usage.trim().split('\n')[0]!.trim())
  lines.push(
    '- `api.' + group.key + '.*` — ' + group.apis.length + ' methods; full signatures: `api.' + group.key + '.__help()`',
  )
  return lines.join('\n')
}

/**
 * The fixed group keeps only a one-line purpose: cut at the first sentence boundary (a
 * semicolon, or a period followed by whitespace / end of text — never a dot inside an
 * identifier such as `web.fetch` or `.value`), truncate further if too long.
 */
function promptSummary(summary: string): string {
  const short = summary.split(/;\s+|\.\s+|\.$/)[0]?.trim() || summary.trim()
  return short.length > 120 ? short.slice(0, 120).trimEnd() + '…' : short
}


