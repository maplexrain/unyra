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
    '工作流「' + name +
    '」没有开放给当前智能体：内置规程面由团队分工固定（agent team 左栏的智能体设置里可查看）；登记工作流只有导师能在自己的设置里勾选放开。'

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
          'tier: builtin=内置 / global=全局 / goal=目标级。' +
          '指令默认简略以节省上下文，可调用 api.wf.get(idOrName) 查看单条完整指令，或调 api.wf.list({ full: true })。' +
          '要独占一整轮的活（出卷、复习、大纲、压缩）用 wf.invoke(idOrName, { params }) 交出去。',
      }
    },

    get: (ref: string) => {
      const key = String(ref ?? '').trim().toLowerCase()
      const hit = listWorkflowRows(store0(), goal()).find(
        (r) => (r.id.toLowerCase() === key || r.name.toLowerCase() === key) && allowed(r),
      )
      if (!hit) {
        return { ok: false, error: '没有这个工作流：' + (ref || '（空）') }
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
          (r.updated ? '已覆盖更新工作流「' + r.entry.name + '」' : '已登记工作流「' + r.entry.name + '」（' + (tier === 'global' ? '全局' : '目标级') + '）') +
          '。它不会进系统提示词——用户在工作流列表里触发它时，instruction 会以 user 消息出现。用 wf.list() 能看到。',
      }
    },

    remove: (ref) => {
      const s = store0()
      const key = ref.trim().toLowerCase()
      const hit = listWorkflowRows(s, goal()).find((r) => r.id.toLowerCase() === key || r.name.toLowerCase() === key)
      if (!hit) {
        return { error: '没有这个工作流：' + (ref || '（空）') + '。可调 api.wf.list() 核对 id 或名字，或查看当前目标的 workflow.json。' }
      }
      if (hit.tier === 'builtin') {
        return { error: '「' + hit.name + '」是内置工作流，删不掉。' }
      }
      deps.set(removeWorkflow(s, hit.id))
      return { ok: true, deleted: hit.name, note: '已删除。设置里的工作流列表也会同步消失。' }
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
            : '没有叫「' + (ref || '（空）') + '」的工作流。可调 api.wf.list() 核对 id 或名字，或查看当前目标的 workflow.json。',
        }
      }
      const run = deps.invokeWorkflow
      if (!run) {
        return { error: '这个执行环境里触发不了工作流：只有导师自己的一轮对话里可以（超级文档的桥里不行）。' }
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
          '「' + hit.name + '」已经排队：**这一轮收口之后**，它的指令会作为一条 user 消息进入你的上下文，' +
          '你在那一轮里接着做。所以现在：① 不要重复调 wf.invoke；② 也不要自己照着这条流程先做一遍' +
          '（那就成两份了）；③ 收尾说清你把什么交了出去、用户接下来会看到什么。' +
          (left.length ? '注意：' + left.join('、') + ' 没有给值（params 里补上），指令里会原样留着。' : ''),
      }
    },
  }
}
