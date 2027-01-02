/**
 * `<my_capabilities>`: the role's **self-description of capabilities**, generated from the
 * real capability surface at runtime and placed at the top.
 *
 * Why this segment exists (execution book chapter 3, 2026-12-02): previously the role's
 * capabilities were "scattered across three places": tool_capabilities listed API names,
 * delegated_capabilities only said "work has these domains you cannot call", and role
 * division mentioned one offhand. Result: when asked "what can you do", the role first
 * called api.help() to look it up, or just answered "I only dispatch; see work for
 * specifics" — the user felt not "one assistant" but "a support desk + subcontractor".
 *
 * Current line: **this table is the role's self-introduction**. It derives from
 * AGENT_API_PLANES / WORK_API_PLANES; when the capability surface changes, the prompt
 * follows automatically (no manual copying), and it answers "what can you do" in first
 * person, with no tool call required.
 */
import { AGENT_API_PLANES, WORK_API_PLANES, type AgentProfileId } from '../../agent/agentProfile'

/** Plain-language English label for every API group (prompt copy stays English even though the UI catalog is localized) */
export const GROUP_LABEL_EN: Record<string, string> = {
  node: 'structure & read nodes and bodies (read-only)',
  memory: 'my memory (working / long-term; check proactively when needed)',
  relay: 'goal-level data hub (named shared data with description, tags and an audit log)',
  web: 'fetch web pages (converted to Markdown)',
  work: 'my own work sessions: create, assign, inspect status, stop',
  chat: 'speak: message the user, groups, other roles, or my work',
  agent: 'registered agent roster (read-only) + my own strategy (read / adjust with an editable bubble)',
  delivery: 'register what this turn delivered (file changes / cited sources)',
  schedule: 'create / edit / delete scheduled reminders',
  exam: 'create papers, read papers, grade, write explanations',
  classroom: 'generate video-style classrooms',
  files: 'read and write goal files (@files)',
  process: 'run commands and processes',
  project: 'read and write files under project paths',
  browser: 'browser tabs',
    userInfo: 'learner profile',
  method: 'goal-scoped persistent functions',
  design: 'design and layout',
  ui: 'UI operations (switch tabs, toast, scroll to document)',
  permission: 'external path approval',
  mcp: 'MCP tools',
  task: 'task list',
  host: 'host messaging and delivery',
  setting: 'application settings (list / search modules, change a setting and show an editable bubble in the chat)',
  core: 'core helpers',
}

/** Plain-language explanation of a role top-level function */
const ROLE_TOP_HUMAN: Record<string, string> = {
  see: 'view an image / a PDF page (the image is attached to my next step)',
  fetch: 'fetch a web page and convert it to Markdown',
  compact: 'context handoff (compress this turn into a summary for the next)',
  ask: 'show a form and wait for the user (not held by the foreground layer; see "what I cannot do" below)',
  wait: 'blocking wait (not held by the foreground layer)',
  tiktok: 'play a system notification sound (not held by the foreground layer)',
}

function labelOf(group: string): string {
  return GROUP_LABEL_EN[group] ?? group
}

/**
 * Generate a role's capability self-description (body of `<my_capabilities>`, outer tags
 * excluded).
 *
 * @param role  built-in role id (external agents have no division surface; callers should
 *              not go through here)
 * @param name  display name (used in the "who am I" line; id by default)
 */
export function myCapabilitiesSectionFor(role: AgentProfileId, name?: string): string {
  const plane = AGENT_API_PLANES[role]
  const workPlane = WORK_API_PLANES[role]

  const ownGroups = plane.groups
    .filter((group) => group !== 'core')
    .map((group) =>
      role === 'creator' && group === 'agent'
        ? '- registered agent roster + my own strategy + create a new external agent from a description (`api.agent.create`)'
        : '- ' + (GROUP_LABEL_EN[group] ?? '`' + group + '` — see `api.' + group + '.__help()`'),
    )
  const ownTops = plane.topLevel
    .filter((key) => key !== 'ask' && key !== 'wait' && key !== 'tiktok')
    .map((key) => '- ' + (ROLE_TOP_HUMAN[key] ?? '`api.' + key + '`'))

  /* The role's domain surface: role should only "know" about it, not call it. Derivation shares a source with WORK_API_PLANES */
  const workGroups = workPlane.groups
    // chat / work are the role-side collaboration surface; work itself does not use them — do not write "work sends channel messages"
    .filter((group) => group !== 'chat' && group !== 'work')
    .map((group) => labelOf(group).replace(/\s*\([^()]*\)\s*$/, '') + ' (`' + group + '` group)')
  const workTops = workPlane.topLevel
    .filter((key) => key !== 'compact' && key !== 'tiktok')
    .map((key) => '`' + key + '`')

  return [
    'I am ' + (name?.trim() || role) + '. This capability map is generated from the surface open to me; I can answer "what can you do" in the first person from it without calling api.help(), and never say "I only dispatch".',
    '',
    '### What I can do directly',
    ...ownGroups,
    ...ownTops,
    '',
    '### Background execution areas',
    'These domain APIs are not in my hands, but they are all my own background execution areas (same goal, same permissions, results come straight back to me):',
    workGroups.length || workTops.length
      ? 'Groups: ' + (workGroups.join(', ') || '(no extra groups)') + '.'
      : '(This layer has no additional domain groups; work only has the fixed execution surface.)',
    workTops.length ? 'Top-level functions: ' + workTops.join(', ') + '.' : '',
    '### What I cannot do (dispatch beyond the boundary, or say honestly that it is not possible)',
    '- Modify nodes: `api.node.create / update / delete` belong to work only; I can only `node.list / node.get / node.search`.',
    '- Show forms and wait for the user: `api.ask` is not on my layer — dispatch work to call `api.ask`, and tell the user "I will check" instead of blocking.',
    '- Write files, run commands, open browsers: all on work\'s domain surface.',
    '',
    '### One-sentence rule of thumb',
    'A one-sentence answer (search, read nodes, check memory) I answer myself; "a thing" (edit a document, create an exam, build a page, run data) I dispatch work via `api.work.send` and carry the user\'s exact words over; the result returns automatically and I decide how to tell the user.' +
      (role === 'creator' ? ' Creating a custom agent from the user\'s description I also do directly with `api.agent.create`.' : ''),
  ]
    .filter((line) => line !== '')
    .join('\n')
}