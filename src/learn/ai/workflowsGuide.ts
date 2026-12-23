/**
 * Built-in workflow guide assembled from built-in workflow skills.
 *
 * Source of truth: built-in workflow skills under `builtin/unyra/skills/workflow-<id>/SKILL.md`
 * (exposed read-only at `@unyra/skills/workflow-<id>`). The skill frontmatter carries the overview bullets and section
 * title; the skill body carries the procedure. `workflowGuideFor` / `workflowSectionFor` /
 * `compactWorkflowSection` keep the same public output shape as before so existing prompt
 * builders, content-generation references, and tests keep consuming one source of truth.
 */
import { builtinWorkflowSkills } from '../../agent/builtinSkills'

/** Fixed order of the numbered sections (matches the skill overview order with differences preserved) */
const SECTION_ORDER: readonly string[] = [
  'teach-node', 'outline', 'exam', 'exam-grade',
  'superlab', 'explain', 'plot-fix', 'compact', 'classroom',
]

const GUIDE_HEADER = [
  '## Built-in skills and task procedures',
  '',
  'Built-in skills are dedicated task procedures built around teaching and task scenarios: a trigger instruction gives only "what to do" and parameters, and steps always follow the procedures below; APIs referenced by procedures follow the sandbox API quick reference.',
].join('\n')

const SKILLS = builtinWorkflowSkills()
/** Order of the overview bullets (from built-in workflow skill order: browser-use before classroom, compact last) */
const OVERVIEW_ORDER: readonly string[] = SKILLS.map((skill) => skill.workflowId).filter(Boolean)

/** Overview bullets grouped by workflow id (a workflow skill may contribute more than one bullet) */
const OVERVIEW_BY_ID: Record<string, string[]> = {}
/** Section title + body grouped by workflow id */
const SECTIONS: Record<string, { title: string; body: string }> = {}
for (const skill of SKILLS) {
  const id = skill.workflowId
  if (!id) continue
  if (skill.overview.length) OVERVIEW_BY_ID[id] = [...skill.overview]
  if (skill.sectionTitle && skill.body) SECTIONS[id] = { title: skill.sectionTitle, body: skill.body }
}

/**
 * Regroup the procedures by the selected built-in workflow plane (ids omitted / null = all).
 * Numbering is recomputed over the selected set (1..N); overview bullets and section text come
 * straight from the built-in workflow skills.
 */
export function workflowGuideFor(ids?: ReadonlySet<string> | null): string {
  const wanted = (id: string): boolean => !ids || ids.has(id)
  const parts: string[] = [GUIDE_HEADER, '', '### Workflow overview']
  for (const id of OVERVIEW_ORDER) if (wanted(id)) parts.push(...(OVERVIEW_BY_ID[id] ?? []))
  let n = 0
  for (const id of SECTION_ORDER) {
    if (!wanted(id)) continue
    const sec = SECTIONS[id]
    if (!sec) continue
    n++
    parts.push('', '### ' + n + '. ' + sec.title, sec.body)
  }
  return parts.join('\n')
}

/** Full workflow guide assembled from all built-in workflow skills */
export const WORKFLOWS_GUIDE = workflowGuideFor()

/**
 * The compact-context procedure section (**unnumbered, standalone section**): appended at the
 * end of the common prefix shared by all four executing roles.
 */
export function compactWorkflowSection(): string {
  const sec = SECTIONS['compact']
  return '### [Compact] Long-session handoff summary (compact)\n' + (sec?.body ?? '')
}

/**
 * Full procedure text for one built-in workflow (title + body), reused by the file-content
 * generation description library.
 */
export function workflowSectionFor(id: string): string {
  const sec = SECTIONS[id]
  return sec ? `### ${sec.title}\n${sec.body}` : ''
}