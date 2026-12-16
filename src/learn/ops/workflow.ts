/**
 * Host implementation for the workflow registry (wf.*) op group (see learn/workflows).
 *
 * Split out of learn/agentOps (see docs/refactor-plan.md 3.5); owns only the wf.* group.
 */

import type { WorkflowOps } from '../../agent/tools'
import type { AgentOpsDeps } from './deps'
import {
  findWorkflow,
  listWorkflowRows,
  removeWorkflow,
  renderWorkflowInstruction,
  upsertWorkflow,
  BUILTIN_WORKFLOW_IDS,
} from '../workflows'

/**
 * Params for wf.invoke: accept strings and numbers only (drop the rest). These values
 * fill {{placeholders}} in the instruction; the model occasionally passes objects /
 * arrays — keeping them would only render as [object Object].
 */
function invokeParams(raw: unknown): Record<string, string | number> {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out: Record<string, string | number> = {}
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === 'string' || typeof v === 'number') out[k] = v
  }
  return out
}

/**
 * Host implementation for the workflow registry (wf.*) (see learn/workflows).
 *
 * View trimmed by the current goal: list gives three segments "built-in + global +
 * current goal"; create defaults to goal level, and only tier: 'global' crosses goals.
 * Built-in entries are listed too (with full instruction) — the model must know which
 * ready-made flows exist and what appears in the user message on trigger, so it does not
 * invent a duplicate set.
 */
export function createWorkflowOps(deps: AgentOpsDeps): WorkflowOps {
  const store0 = () => deps.getLatest()
  const goal = () => deps.goalId()
  /**
   * Authorization surface (agent team division, see AgentWfGrant in agent/agentProfile):
   * built-in procedures are checked against the fixed surface by voice (division is fixed by
   * the architecture, read-only in settings); registered entries go by the registered
   * whitelist (null = no limit; only the mentor gets that). Default = no limit (the old line
   * for sub-agent / superdoc bridge). An over-privileged trigger is rejected on the spot in
   * invoke, with a note on where to loosen it.
   */
  const grant = deps.workflowGrant ?? { builtin: BUILTIN_WORKFLOW_IDS, registered: null }
  const allowed = (row: { id: string; tier: string }): boolean =>
    row.tier === 'builtin'
      ? grant.builtin.has(row.id.toLowerCase())
      : grant.registered === null || grant.registered.has(row.id.toLowerCase())
  const pick = <T extends { id: string; tier: string }>(rows: T[]): T[] => rows.filter((r) => allowed(r))
  const denied = (name: string): string =>
    'Workflow "' + name +
    '" is not enabled for this agent: built-in procedure surfaces are fixed by team division (viewable in agent settings in the agent team left pane); registered workflows can only be enabled by the mentor in their own settings.'

  return {
    list: (opts?: unknown) => {
      const o = opts && typeof opts === 'object' ? (opts as Record<string, unknown>) : {}
      const rows = pick(listWorkflowRows(store0(), goal()))
      const isFull = o.full === true || o.brief === false
      return {
        count: rows.length,
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          tier: r.tier,
          description: r.description,
          chars: r.instruction.length,
          ...(isFull ? { instruction: r.instruction } : {}),
        })),
        note:
          'tier: builtin / global / goal. ' +
          'Instructions are brief by default to save context; call api.wf.get(idOrName) for one full instruction, or api.wf.list({ full: true }). ' +
          'For work that should own a whole round (exam, review, outline, compaction), dispatch with wf.invoke(idOrName, { params }).',
      }
    },

    get: (ref: string) => {
      const key = String(ref ?? '').trim().toLowerCase()
      const hit = listWorkflowRows(store0(), goal()).find(
        (r) => (r.id.toLowerCase() === key || r.name.toLowerCase() === key) && allowed(r),
      )
      if (!hit) {
        return { ok: false, error: 'No such workflow: ' + (ref || '(empty)') }
      }
      return {
        ok: true,
        id: hit.id,
        name: hit.name,
        tier: hit.tier,
        description: hit.description,
        instruction: hit.instruction,
        params: hit.params,
      }
    },

    create: (input) => {
      const rec = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
      const tier = rec.tier === 'global' ? ('global' as const) : ('goal' as const)
      const r = upsertWorkflow(store0(), tier, goal(), rec, Date.now())
      if (!r.ok) return { error: r.error }
      deps.set(r.store)
      return {
        ok: true,
        id: r.entry.id,
        name: r.entry.name,
        tier,
        ...(r.updated ? { updated: true } : { created: true }),
        note:
          (r.updated ? 'Updated workflow "' + r.entry.name + '"' : 'Registered workflow "' + r.entry.name + '" (' + (tier === 'global' ? 'global' : 'goal') + ')') +
          '. It does not enter the system prompt — when the user triggers it from the workflow list, instruction appears as a user message. Visible via wf.list().',
      }
    },

    remove: (ref) => {
      const s = store0()
      const key = ref.trim().toLowerCase()
      const hit = listWorkflowRows(s, goal()).find((r) => r.id.toLowerCase() === key || r.name.toLowerCase() === key)
      if (!hit) {
        return { error: 'No such workflow: ' + (ref || '(empty)') + '. Call api.wf.list() to check the id or name, or view workflow.json in the current goal.' }
      }
      if (hit.tier === 'builtin') {
        return { error: '"' + hit.name + '" is a built-in workflow and cannot be deleted.' }
      }
      deps.set(removeWorkflow(s, hit.id))
      return { ok: true, deleted: hit.name, note: 'Deleted. The workflow list in settings disappears too.' }
    },

    /**
     * Trigger a workflow (see WorkflowOps.invoke and deps.invokeWorkflow).
     *
     * **Not run on the spot**: the workflow instruction must enter context as a new user
     * message, but the calling turn is still running — it can only be handed to the host to
     * queue, and the host starts another turn after this one closes. So here are only three
     * things: find this flow, hand the intent up, and phrase "queued" in a way the model
     * understands (it would otherwise easily follow the flow itself and produce a duplicate).
     */
    invoke: (ref, opts) => {
      const key = String(ref ?? '').trim().toLowerCase()
      const hit = listWorkflowRows(store0(), goal()).find(
        (r) => (r.id.toLowerCase() === key || r.name.toLowerCase() === key) && allowed(r),
      )
      if (!hit) {
        const anywhere = findWorkflow(store0(), goal(), ref)
        return {
          error: anywhere
            ? denied(anywhere.name)
            : 'No workflow named "' + (ref || '(empty)') + '". Call api.wf.list() to check the id or name, or view workflow.json in the current goal.',
        }
      }
      const run = deps.invokeWorkflow
      if (!run) {
        return { error: 'Workflows cannot be triggered in this execution environment: only in the mentor\'s own conversation round (not in the super document bridge).' }
      }
      const params = invokeParams(opts.params)
      const queued = run(hit.id, Object.keys(params).length ? { params } : {})
      // The host may reject it (this turn already queued one, chain too long…): its reason beats the boilerplate here; return it verbatim to the model
      if (queued && typeof queued === 'object' && typeof (queued as { error?: unknown }).error === 'string') {
        return queued
      }
      // Placeholders without a value stay verbatim in the instruction (see renderWorkflowInstruction); point this out early
      const left = [...new Set(renderWorkflowInstruction(hit.instruction, params).match(/\{\{\w+\}\}/g) ?? [])]
      return {
        ok: true,
        workflow: hit.name,
        queued: true,
        note:
          '"' + hit.name + '" is queued: **after this round closes**, its instruction enters your context as a user message, ' +
          'and you continue in that round. So now: ① do not call wf.invoke again; ② do not execute this procedure yourself now ' +
          '(that would duplicate it); ③ close by stating what you handed off and what the user will see next. ' +
          (left.length ? 'Note: ' + left.join(', ') + ' had no value (fill them in params); they stay verbatim in the instruction.' : ''),
      }
    },
  }
}
