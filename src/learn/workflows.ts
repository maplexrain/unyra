import type { PromptModule } from './ai/promptModules'
import type { LearnStore, WorkflowEntry } from './types'
import { builtinWorkflowSkills } from '../agent/builtinSkills'

/**
 * Workflows: task templates **not driven directly by one user message** (start lecture, recall,
 * author paper, super lab, ...).
 *
 * Two distinct things from method (learn/methods): method stores **executable code**, run by
 * the sandbox on the spot; workflows store **instruction text** — when triggered it enters the
 * context as one whole user message (hidden message, shown as a divider bar in the UI),
 * **never the system prompt**. This lets both hold:
 * - The system prompt stays goal-related only (prefix cache stable, see the note in
 *   buildTeacherSystem);
 * - Each workflow's instruction can be long and changed anytime; the cost lands only on the
 *   triggering turn.
 *
 * Three levels: **built-in** (shipped with the app, loaded from the built-in skill files under
 * `@unyra/skills/workflow-<id>/SKILL.md` frontmatter `trigger`) / **global** (cross-goal, follows
 * the user, stored in state.json) / **goal-level** (available to the current goal only, stored
 * in the goal directory's workflow.json). Same-name same-level registration overwrites — that
 * is 'updating a workflow', same rule as method.
 */

/** Name cap: enough for 'pre-class warm-up start lecture'; prevents a slip pasting the whole instruction into the name */
export const WORKFLOW_NAME_MAX = 64
/** Per-instruction cap: same order of magnitude as a method function body (it enters the context whole on trigger, cannot be bigger) */
export const WORKFLOW_TEXT_MAX = 60_000

export type WorkflowTier = 'builtin' | 'global' | 'goal'

/**
 * A workflow's full face in the list. Built-in entries have three extras over registered ones:
 * host prep before trigger (prep), the placeholder list in the instruction (params), and whether
 * it can run directly from the list (runnable).
 */
export interface WorkflowRow extends WorkflowEntry {
  tier: WorkflowTier
  /**
   * Host prep before trigger, two kinds:
   * - 'ask': ring a bell. The first step of a question-type workflow is a form above the input
   *   box; the user cannot hear it while staring at the document — this bell makes it visible.
   * - 'show': ring too. The deliverable is right where the user is looking (error card, code
   *   block) (the spinner on the code block, then the lit 'run' button); one bell is enough,
   *   nothing else.
   *
   * The two tiers currently **behave the same** (both ring) — splitting them only labels the
   * workflow's interaction form: pops a form and waits for user action (ask), or just lays
   * things out (show). The other old approach ('ask' additionally switches the conversation bar
   * to main) was withdrawn along with api.ui.switchMain: the main bar belongs to the user.
   */
  prep?: 'ask' | 'show'
  /** {{placeholder}} list in instruction: the trigger side must fill these parameters */
  params?: string[]
  /** Whether it can run directly from the workflow list: authoring / grading need a dedicated entry (choose type/level / submit first); the list gives them no button */
  runnable: boolean
}

/** Built-in entry definition shape: no timestamp (they were not 'registered'), runnable may be omitted (default true). */
type BuiltinDef = Omit<WorkflowRow, 'tier' | 'runnable' | 'createdAt' | 'updatedAt'> & {
  runnable?: boolean
}

/**
 * Built-in trigger rows are derived from the built-in workflow skills:
 * `builtin/unyra/skills/workflow-<id>/SKILL.md` frontmatter `trigger` fields carry only the
 * trigger instruction + parameters; the procedure body stays in the same skill file and is read
 * on demand by the agent (`@unyra/skills/workflow-<id>/SKILL.md`).
 */
function builtinDefsFromSkills(): BuiltinDef[] {
  return builtinWorkflowSkills()
    .filter((skill) => skill.trigger)
    .sort((a, b) => (a.trigger!.order - b.trigger!.order) || a.dirName.localeCompare(b.dirName, 'en'))
    .map((skill) => {
      const trigger = skill.trigger!
      return {
        id: skill.workflowId,
        name: trigger.name,
        description: trigger.description,
        instruction: trigger.instruction,
        ...(trigger.params.length ? { params: trigger.params } : {}),
        ...(trigger.prep ? { prep: trigger.prep } : {}),
        runnable: trigger.runnable,
      }
    })
}

const BUILTIN_DEFS: BuiltinDef[] = builtinDefsFromSkills()

/** Built-in workflow id set: normalize validates registration keys, and the UI judges 'is it built-in' from it */
export const BUILTIN_WORKFLOW_IDS: ReadonlySet<string> = new Set(BUILTIN_DEFS.map((d) => d.id))

/* ---------- Host prep before trigger ---------- */

/**
 * What the host should do before a workflow triggers.
 *
 * One rule only: **prep-bearing ones ring a bell** (question-type forms need the user to look
 * up; display-type deliverables need him to know the result is in the conversation); ones without
 * prep do not even ring — those were clicked by the user himself, he is already looking.
 *
 * This **no longer switches the main slot** (originally only 'ask' did): the main bar belongs to
 * the user; after tab-ization, 'which side is in front' is his own choice, and stealing the
 * gaze is not worth doing from one workflow trigger.
 *
 * Extracted as a pure function so this rule has a place to pin down (see tests/workflows.test.ts):
 * written in useAgent's callback, it could only be verified by really running a turn.
 */
export function workflowPrep(prep: WorkflowRow['prep']): { beep: boolean } {
  return { beep: !!prep }
}

/**
 * Which prompt modules to inject when a workflow triggers:
 * A registered entry's prompt is its own procedure text, dynamically made into a module keyed
 * by wf:<id> (injected once per context; dedup done on the host side). Built-in entries'
 * procedures live in their built-in skill bodies under `@unyra/skills/workflow-<id>/SKILL.md`,
 * no longer injected inline; built-in promptModule field retired. No registered prompt = empty.
 */
export function workflowModules(
  row: Pick<WorkflowRow, 'id' | 'name' | 'prompt'>,
): PromptModule[] {
  const out: PromptModule[] = []
  if (typeof row.prompt === 'string' && row.prompt.trim()) {
    out.push({ key: 'wf:' + row.id, title: row.name, text: row.prompt })
  }
  return out
}

/** Built-in workflow list (order = display order in settings; timestamp 0 — they were not registered) */
export function builtinWorkflowRows(): WorkflowRow[] {
  return BUILTIN_DEFS.map((d) => ({
    ...d,
    tier: 'builtin' as const,
    runnable: d.runnable ?? true,
    createdAt: 0,
    updatedAt: 0,
  }))
}

/* ---------- Registry pure logic ---------- */

const globalOf = (store: LearnStore): WorkflowEntry[] => store.workflows?.global ?? []
const goalOf = (store: LearnStore, goalId: string): WorkflowEntry[] =>
  goalId ? (store.workflows?.byGoal?.[goalId] ?? []) : []

/** Merge the three levels into one list: built-in first, then global, then goal-level (same-name ones cannot exist — deduped by name at registration) */
export function listWorkflowRows(store: LearnStore, goalId: string | null): WorkflowRow[] {
  const rows: WorkflowRow[] = builtinWorkflowRows()
  for (const e of globalOf(store)) rows.push({ ...e, tier: 'global', runnable: true })
  if (goalId) for (const e of goalOf(store, goalId)) rows.push({ ...e, tier: 'goal', runnable: true })
  return rows
}

/**
 * Find a workflow by id or name (case-insensitive — the trigger side's copy drifts in case,
 * same tolerance as method). Three-level lookup: built-in first, global next, goal-level last.
 */
export function findWorkflow(store: LearnStore, goalId: string | null, ref: string): WorkflowRow | null {
  const key = (ref ?? '').trim().toLowerCase()
  if (!key) return null
  return listWorkflowRows(store, goalId).find((r) => r.id.toLowerCase() === key || r.name.toLowerCase() === key) ?? null
}

/**
 * Create / overwrite a registered workflow (global or goal-level; built-ins cannot be created
 * or overwritten). Same-name same-level overwrites (that is an update); returns the new store
 * and final entry, with reason when validation fails.
 */
export function upsertWorkflow(
  store: LearnStore,
  tier: 'global' | 'goal',
  goalId: string,
  input: { name?: unknown; instruction?: unknown; description?: unknown; prompt?: unknown },
  at: number,
): { ok: true; store: LearnStore; entry: WorkflowEntry; updated: boolean } | { ok: false; error: string } {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const instruction = typeof input.instruction === 'string' ? input.instruction.trim() : ''
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  if (!name) return { ok: false, error: 'wf.create requires name (the workflow name used for listing and triggering)' }
  if (name.length > WORKFLOW_NAME_MAX) {
    return { ok: false, error: `Workflow name must be at most ${WORKFLOW_NAME_MAX} characters (got ${name.length})` }
  }
  if (!instruction) {
    return { ok: false, error: 'wf.create requires instruction (the full task instruction sent as a user message on trigger)' }
  }
  if (instruction.length > WORKFLOW_TEXT_MAX) {
    return { ok: false, error: `instruction must be at most ${WORKFLOW_TEXT_MAX} characters (got ${instruction.length}); write steps concisely` }
  }
  // Procedure prompt (optional): if given, validate length; if omitted, keep the original one (omitting prompt on update ≠ clearing)
  let prompt: string | undefined
  if (typeof input.prompt === 'string' && input.prompt.trim()) {
    prompt = input.prompt.trim()
    if (prompt.length > WORKFLOW_TEXT_MAX) {
      return { ok: false, error: `prompt must be at most ${WORKFLOW_TEXT_MAX} characters (got ${prompt.length})` }
    }
  }
  const list = tier === 'global' ? globalOf(store) : goalOf(store, goalId)
  const existing = list.find((w) => w.name.toLowerCase() === name.toLowerCase())
  const entry: WorkflowEntry = existing
    ? {
        ...existing,
        instruction,
        description: description || existing.description,
        ...(prompt !== undefined ? { prompt } : {}),
        updatedAt: at,
      }
    : {
        id: 'wf_' + at.toString(36) + Math.random().toString(36).slice(2, 8),
        name,
        description,
        instruction,
        ...(prompt !== undefined ? { prompt } : {}),
        createdAt: at,
        updatedAt: at,
      }
  const nextList = existing ? list.map((w) => (w === existing ? entry : w)) : [...list, entry]
  const book = {
    global: tier === 'global' ? nextList : (store.workflows?.global ?? []),
    byGoal: tier === 'goal' ? { ...(store.workflows?.byGoal ?? {}), [goalId]: nextList } : (store.workflows?.byGoal ?? {}),
  }
  return { ok: true, store: { ...store, workflows: book }, entry, updated: !!existing }
}

/** Delete one registered workflow by id (looked up across global and every goal level); return the store unchanged when absent */
export function removeWorkflow(store: LearnStore, id: string): LearnStore {
  const key = (id ?? '').trim().toLowerCase()
  if (!key) return store
  const global = globalOf(store)
  const byGoal = { ...(store.workflows?.byGoal ?? {}) }
  let removedId: string | null = null
  let nextGlobal = global
  const hitGlobal = global.find((w) => w.id.toLowerCase() === key)
  if (hitGlobal) {
    removedId = hitGlobal.id
    nextGlobal = global.filter((w) => w.id.toLowerCase() !== key)
  }
  for (const [goalId, list] of Object.entries(byGoal)) {
    const hitGoal = list.find((w) => w.id.toLowerCase() === key)
    if (!hitGoal) continue
    if (!removedId) removedId = hitGoal.id
    const rest = list.filter((w) => w.id.toLowerCase() !== key)
    if (rest.length) byGoal[goalId] = rest
    else delete byGoal[goalId]
  }
  if (!removedId) return store
  return { ...store, workflows: { global: nextGlobal, byGoal } }
}

/**
 * Replace {{placeholders}} in the instruction with actual arguments; placeholders not given stay
 * as-is — that is a missing parameter written at registration time, and the trigger side (and
 * user) seeing it is better than silently replacing with an empty string.
 */
export function renderWorkflowInstruction(text: string, params?: Record<string, string | number>): string {
  /*
   * The standard semantics of optional parameters is 'omit the whole line when not given':
   * a placeholder appearing in a line that is **not in the parameter table** = its awaited
   * argument did not come, so this line does not enter the instruction (missing parameters are
   * taught by the prompt module to judge from context, instead of staring at a line of
   * placeholder). The criterion looks up by placeholder name before filling values — even a real
   * double-brace inside a parameter value is not false-matched.
   * The parameter table absent entirely (params omitted) = every placeholder went unwaiting;
   * lines are still omitted one by one — **never send {{placeholder}} to the model as-is** (the
   * caller forgot to pass args, the instruction degrades to a bare standard title).
   */
  const table = params ?? {}
  const lines = text.split('\n').filter((line) => {
    for (const m of line.matchAll(/\{\{(\w+)\}\}/g)) if (!(m[1] in table)) return false
    return true
  })
  return lines.join('\n').replace(/\{\{(\w+)\}\}/g, (whole, key: string) => (key in table ? String(table[key]) : whole))
}

/**
 * Validate a registered list on read-back: drop entries with a wrong field shape, keep the first
 * of same-name ones (a hand-made duplicate shows two identical rows in the list, and on trigger
 * it is unclear which one).
 */
export function normalizeWorkflowEntries(raw: unknown): WorkflowEntry[] {
  if (!Array.isArray(raw)) return []
  const out: WorkflowEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const m = item as Record<string, unknown>
    const name = typeof m.name === 'string' ? m.name.trim().slice(0, WORKFLOW_NAME_MAX) : ''
    const instruction = typeof m.instruction === 'string' ? m.instruction : ''
    if (!name || !instruction) continue
    if (out.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue
    out.push({
      id: typeof m.id === 'string' && m.id.trim() ? m.id : 'wf_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      name,
      description: typeof m.description === 'string' ? m.description : '',
      instruction,
      // Procedure prompt (for dynamic injection, see workflowModules): omit this block when shape is wrong
      ...(typeof m.prompt === 'string' && m.prompt.trim() ? { prompt: m.prompt } : {}),
      createdAt: typeof m.createdAt === 'number' ? m.createdAt : Date.now(),
      updatedAt: typeof m.updatedAt === 'number' ? m.updatedAt : Date.now(),
    })
  }
  return out
}