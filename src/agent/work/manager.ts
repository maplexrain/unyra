/**
 * The work host manager: one instance per role conversation (held by useAgent per conversationId,
 * alive across rounds).
 *
 * - The role side calls list/status/stop/create/kill/send through WorkSandboxApi;
 * - The work side has only HostSandboxApi: host.send writes the delivery back to the role's Work
 *   channel;
 * - Multiple works may run concurrently; one work runs only one round at a time, an in-flight send
 *   is injected at the jump boundary;
 * - work has no persona, no role context; the system prompt is assembled fresh each round by
 *   buildSystem, no creation-time snapshot read.
 *
 * The session ledger lives on Conversation.works (persisted with chat.json, gone with the role
 * conversation's deletion); the manager itself keeps only in-memory state: running handles,
 * injection queues. After the process is killed, running resets to interrupted (registry load
 * normalization), the injection queue vanishes with the process.
 */
import { countTokens, type ReasoningEffort, type StreamFn } from '../../ai/types'
import type { ResolvedProvider } from '../../ai/client'
import type { AgentEvent, AgentPart, ChannelExtra, ChannelLink, ConversationMessage, MessageUsage, WorkOriginContext, WorkSession, WorkStatus } from '../types'
import type { AgentProfileId } from '../agentProfile'
import { createExecuteTools } from '../sandbox/execute'
import type { AskFormPayload } from '../tools'
import type { MemoryOps } from '../sandbox/types'
import { deliveryDiff, emptyDelivery, hasDelivery, mergeDelivery, renderDeliveryManifest, type DeliveryRecord } from '../delivery'
import { validateDeliverySubmission } from '../deliverySchema'
import { buildWorkInboundBody, normalizeRefMessageIds } from '../roleWork/inboundBody'
import type { HostSendInput, WorkCallResult, WorkCreateInput, WorkSendInput, WorkStatusResult, WorkSummary, WorkSandboxApi } from '../roleWork/types'
import { defaultWorkName } from '../roleWork/types'
import { apiBriefForGroups } from './groups'
import { workRuntimeApiAllow } from '../agentProfile'
import { runWorkTask, type WorkRunOutcome } from './runner'
import { createTaskOps, taskBriefOf, taskFromWorkflow, taskIsOpen, taskWakeReminder } from './task'
import type { WorkflowDefinition } from '../workflow/types'
import { loadImagesFor } from '../../learn/images'
import { loadAttachTexts } from '../../learn/agent/transfer'

const NAME_PATTERN = /^[^\s/\\:*?"<>|]{1,32}$/
/** Max times one unsubmitted task may force-wake the work */
const MAX_TASK_FORCE_WAKES = 5
/**
 * Context upper bound (token) the work can keep reusing. At the line it is no longer dispatched;
 * `send` deletes the old one and creates a new one when safe. The work layer has no compaction:
 * a full context can only be retired, not pushed a summary back into the same work.
 */
export const WORK_CONTEXT_LIMIT = 100_000

/**
 * One message ledger the work sends back to the role: all protocol fields beyond the body.
 * Collected into one type because the manager and learn/ops/host implementations in two places
 * must be isomorphic (otherwise the admin surface and runtime surface fork); sharing one shape is
 * more reliable than each hand-writing an object literal.
 */
export interface WorkDeliveryMeta {
  quoteMessageId?: string
  auto?: boolean
  extra?: ChannelExtra
  delivery?: DeliveryRecord
  /** Reply packet nature: delivery (default) / discuss / handoff */
  kind?: 'delivery' | 'discuss' | 'handoff'
  /** Internal note for the role (why done this way, where the detour was) */
  internalNotes?: string
  /** Source channel bound at dispatch: carried along by the work itself, the role routes by it */
  originContext?: WorkOriginContext
}

export interface WorkTurnConfig {
  sandbox: Parameters<typeof createExecuteTools>[0]
  provider: ResolvedProvider
  model: string
  effort?: ReasoningEffort
  contextWindow: number
  /**
   * work's api.ask: the work layer does not go through the role's mind, but the inquiry must
   * enter the role's current channel under the role's identity. Injected by the host; absent falls
   * back to the role's own ask in the sandbox base (usually shorter-lived, not recommended).
   */
  ask?: (workId: string, form: AskFormPayload, signal: AbortSignal) => Promise<unknown>
  /** This round's work memory (isolated by work id); injected by the host */
  memory?: (workId: string) => MemoryOps
  /**
   * Build the exam group fresh by the node bound to the work. The role-round exam belongs only to
   * the role's current node, cannot be reused for work; when the work node differs or there is no
   * node at round start, it must be rebuilt here by work.nodeId.
   */
  examFor?: (nodeId: string) => Parameters<typeof createExecuteTools>[0]['exam']
  /** Build the tmp scope fresh by the node bound to the work; when not injected, reuse the role round-start copy */
  tmpFor?: (nodeId: string) => Parameters<typeof createExecuteTools>[0]['tmp']
  /** API groups added by the entity beyond work's inherent surface (see AgentProfile.apiAdditions) */
  apiAdditions?: readonly string[]
}

export interface WorkManagerDeps {
  roleId: AgentProfileId
  /** An external agent's work keeps only the inherent API surface; extra capability goes through apiAdditions */
  external?: boolean
  /** The role's display name: written into the Work channel metadata, so the model/UI does not see only the role id */
  roleName?: string
  roleConversationId: string
  goalId?: string
  getWorks: () => WorkSession[]
  setWorks: (update: (prev: WorkSession[]) => WorkSession[]) => void
  /** The system prompt assembled fresh each round from the current prompt-file order (no persona); the second arg is the entity's added API groups */
  buildSystem: (roleId: AgentProfileId, apiAdditions?: readonly string[]) => string
  /** Find a user message in the role session by messageId (for forwarding) */
  roleMessage: (messageId: string) => ConversationMessage | null
  /** Record one outbound work channel message into the role's channel stream */
  appendOutbound: (work: WorkSession, text: string, meta: WorkDeliveryMeta) => void
  /** host.send / automatic fallback: write the delivery back to the role (the host owns channel write + injection/round start) */
  deliverToRole: (work: WorkSession, text: string, meta: WorkDeliveryMeta) => void
  /**
   * This loop's source channel (bound by Runtime): snapshotted to WorkSession.origin at dispatch,
   * carried back verbatim in the work reply. When the host does not inject, fall back to the work's
   * own link snapshot.
   */
  originOf?: () => WorkOriginContext | null
  /** Resolve the workflow by that role's registry; a send with workflow fails when not injected */
  resolveWorkflow?: (id: string) => WorkflowDefinition | null
  /** This session's strong channel association (a snapshot copied at this work's creation, deciding which channel the panel appears on) */
  link?: () => ChannelLink | undefined
  onEvent?: (workId: string, runId: string, e: AgentEvent) => void
  onRunEnd?: (workId: string, runId: string) => void
  stream?: StreamFn
}

export interface WorkManager {
  api: WorkSandboxApi
  setTurn(config: WorkTurnConfig): void
  abortAll(): void
  hasRunning(): boolean
  /** UI only: pause the current round, keep work and task; state recorded as paused, resumable via start. */
  pause(id: string): WorkCallResult
  /** UI only: send a continue instruction to a paused / stopped / idle work and run again. */
  start(id: string, text?: string): WorkCallResult
  /**
   * UI only: stop with a termination statement. Close the current loop first, then send the
   * statement as a Work channel message to the role and activate it; without a statement the caller
   * should use api.stop (hard terminate, no role notification).
   */
  stopWithStatement(id: string, statement: string): WorkCallResult
}

interface PendingInjection {
  text: string
  /** The injected task message: append after the current parts land, preserving the real user/assistant order */
  message: ConversationMessage
}

interface RunHandle {
  runId: string
  ctrl: AbortController
  /** Instructions the role added mid-run, queued together with the task message */
  injections: PendingInjection[]
  stopRequested: boolean
  /** The user's written termination statement; with it, the closing note reads "user terminated", not role hard stop */
  stopStatement?: string
  /** UI pause: stop this round but keep work and task; closing state recorded as paused */
  pauseRequested: boolean
  /** Interruption caused by host-level cascade stop (role stop / unload); do not report back to the role */
  hostAborted: boolean
  /** Whether this round has already explicitly host.sent */
  delivered: boolean
  startedAt: number
}

export function createWorkManager(deps: WorkManagerDeps): WorkManager {
  const running = new Map<string, RunHandle>()
  let turn: WorkTurnConfig | null = null

  const save = (next: WorkSession): void => {
    deps.setWorks((prev) => (prev.some((w) => w.id === next.id) ? prev.map((w) => (w.id === next.id ? next : w)) : [...prev, next]))
  }

  /** id is the primary criterion; the display name is allowed only as a **unique same-name** fallback at send time */
  const find = (raw: string): WorkSession | null => {
    const id = raw.trim()
    return deps.getWorks().find((w) => w.id === id) ?? null
  }

  const patch = (id: string, fn: (w: WorkSession) => WorkSession): void => {
    deps.setWorks((prev) => prev.map((w) => (w.id === id ? fn(w) : w)))
  }

  const appendMessage = (id: string, message: ConversationMessage): void => {
    patch(id, (w) => ({ ...w, messages: [...w.messages, message], lastActiveAt: Date.now() }))
  }

  const flushParts = (id: string, parts: AgentPart[], usage?: MessageUsage): void => {
    if (!parts.length) return
    const msg: ConversationMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      parts,
      ...(usage ? { usage } : {}),
      ts: Date.now(),
    }
    appendMessage(id, msg)
  }

  const hostApi = (workId: string): NonNullable<Parameters<typeof createExecuteTools>[0]['host']> => ({
    send: (input: HostSendInput) => {
      const work = deps.getWorks().find((w) => w.id === workId)
      if (!work) return { ok: false, code: 'WORK_NOT_FOUND', error: '这个 work 已经被删除了' }
      const text = input.text.trim()
      if (!text) return { ok: false, code: 'WORK_SEND_EMPTY', error: 'host.send 需要 text' }

      /*
       * The reply packet nature decides whether it counts as "delivery": discuss (consult / rebuttal /
       * request) and handoff (cannot do it, request transfer) must go back into the role's context, but
       * **must not** mark handle.delivered true, otherwise the role thinks the task is closed and the
       * user never gets a final answer.
       */
      const kind = input.kind === 'discuss' || input.kind === 'handoff' ? input.kind : 'delivery'
      if (kind === 'handoff' && !input.handoff?.missingCapability?.trim()) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY',
          error: 'kind: "handoff" 必须带 handoff.missingCapability：说清缺哪项能力，role 才知道去补什么。',
        }
      }

      /*
       * Delivery merged into the return packet (strong validation at the call mouth, not in the
       * prompt): validation failure returns a structured code on the spot, the model re-executes once
       * to fix it; on pass it merges with this work's cumulative ledger, appends the list to the body
       * end, and the role knows it can forward via chat.send({ deliveryFrom }).
       */
      const checked = input.delivery === undefined ? null : validateDeliverySubmission(input.delivery)
      if (checked && !checked.ok) return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: checked.error }
      const added = checked?.value
      const before = work.delivery
      let merged = before
      if (added) {
        merged = mergeDelivery(
          merged ? { files: [...merged.files], sources: [...merged.sources] } : emptyDelivery(),
          added,
        )
      }
      // A single message carries only this diff; work.delivery keeps the cumulative ledger, so old items do not resurface when the role forwards.
      const diff = added && merged ? deliveryDiff(before, merged) : undefined
      const shown = diff && hasDelivery(diff) ? diff : undefined
      const body = shown ? text + '\n\n' + renderDeliveryManifest(shown) : text

      if (kind === 'delivery') {
        const handle = running.get(workId)
        if (handle) handle.delivered = true
        patch(workId, (w) => ({
          ...w,
          lastDelivery: text,
          lastActiveAt: Date.now(),
          ...(merged ? { delivery: merged } : {}),
        }))
      } else {
        // discuss / handoff is just one progress on this line, does not overwrite the previous delivery body, nor change delivered
        patch(workId, (w) => ({ ...w, lastActiveAt: Date.now(), ...(merged ? { delivery: merged } : {}) }))
      }
      deps.deliverToRole(work, body, {
        ...(input.messageId ? { quoteMessageId: input.messageId } : {}),
        ...(input.extra ? { extra: input.extra } : {}),
        ...(shown ? { delivery: shown } : {}),
        ...(kind !== 'delivery' ? { kind } : {}),
        ...(input.internalNotes?.trim() ? { internalNotes: input.internalNotes.trim() } : {}),
        ...(work.origin ? { originContext: work.origin } : {}),
      })
      return {
        ok: true,
        delivered: kind === 'delivery',
        thisCall: { files: shown?.files.length ?? 0, sources: shown?.sources.length ?? 0 },
        cumulative: { files: merged?.files.length ?? 0, sources: merged?.sources.length ?? 0 },
        files: merged?.files.length ?? 0,
        sources: merged?.sources.length ?? 0,
        ...(kind === 'delivery' && !merged
          ? {
              warnings: [
                '这次没有 delivery 账：role 只收到正文，文件清单是空的。本轮若写过文件，请在 delivery.files 里补上路径再发一次交付说明。',
              ],
            }
          : {}),
        ...(kind !== 'delivery' ? { kind } : {}),
      }
    },
  })

  const workSandbox = (cfg: WorkTurnConfig, work: WorkSession) => {
    /*
     * The apiBrief in the prompt and the actual facade must be the same copy: with no bound node the
     * exam group is not assembled, and the capability surface must be dropped in step — otherwise it
     * becomes "prompt says it exists, api.exam cannot be called" again.
     */
    const allow = workRuntimeApiAllow(deps.roleId, cfg.apiAdditions, { sharedOnly: deps.external })
    const effectiveAllow = work.nodeId ? allow : allow.filter((group) => group !== 'exam')
    return {
    ...cfg.sandbox,
    /*
     * exam / tmp are rebuilt by **this work's node**, the role round-start snapshot cannot be reused:
     * that role round may not be looking at a node, while the work task body explicitly writes
     * node=…. When no node is bound, tmp falls back to the stable scope `work:<id>`, at least not
     * lost when the role switches nodes.
     */
    ...(work.nodeId && cfg.examFor ? { exam: cfg.examFor(work.nodeId) } : {}),
    ...(cfg.tmpFor ? { tmp: cfg.tmpFor(work.nodeId ?? 'work:' + work.id) } : {}),
    // work cannot dispatch work further down, cannot send channels, cannot approve external paths; even if these groups exist in the base they are blocked dead by apiAllow,
    // here the injection fields are cleared again, so buildApi does not assemble an empty shell.
    work: undefined,
    chat: undefined,
    permission: undefined,
    delivery: undefined,
    memory: cfg.memory?.(work.id),
    host: hostApi(work.id),
    task: createTaskOps(
      () => deps.getWorks().find((w) => w.id === work.id)?.task,
      (task) => patch(work.id, (w) => ({ ...w, task, lastActiveAt: Date.now() })),
      () => crypto.randomUUID(),
    ),
    ...(cfg.ask ? { ask: (form: AskFormPayload) => cfg.ask!(work.id, form, running.get(work.id)?.ctrl.signal ?? new AbortController().signal) } : {}),
    // wait, like ask, uses work's own run signal: the role round ended long ago, the role's ctrl cannot be relied on as life-or-death.
    wait: (ms: number) =>
      new Promise<void>((resolve, reject) => {
        const signal = running.get(work.id)?.ctrl.signal
        if (signal?.aborted) {
          reject(new Error('等待被用户中止'))
          return
        }
        const timer = setTimeout(() => {
          cleanup()
          resolve()
        }, ms)
        const onAbort = () => {
          cleanup()
          reject(new Error('等待被用户中止'))
        }
        const cleanup = () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
        }
        signal?.addEventListener('abort', onAbort, { once: true })
      }),
    apiAllow: effectiveAllow,
    apiBrief: apiBriefForGroups(effectiveAllow),
    // The role's node read-only whitelist must not leak into work: work must stay writable along its own domain surface.
    // userInfo is given to work read-only: profile writes still belong to the role / user, not changed by the execution layer.
    apiMethods: { userInfo: ['get'] },
    }
  }

  /**
   * System report on abnormal work termination: not a user/role stop-by-choice, the role must know
   * this round did not deliver normally. It goes through an ordinary Work channel message: the role
   * starts a round when idle, injects at the jump boundary when running.
   */
  const reportAbnormal = (work: WorkSession, issue: string, kind: 'error' | 'interrupted' | 'incomplete' | 'unavailable'): void => {
    const label =
      kind === 'error'
        ? '出错'
        : kind === 'interrupted'
          ? '被中断'
          : kind === 'incomplete'
            ? '异常结束（输出不完整）'
            : '无法启动'
    const text = [
      `【work 异常终止】work「${work.name}」本轮${label}。`,
      kind === 'incomplete' ? '已交付的部分可能不完整，请先核对再决定是否沿用。' : '本轮没有正常交付。',
      `原因：${issue}`,
      '上下文与已完成的进度仍然保留。请据此判断：续派同一个 work、改用其它 work，或先向用户说明当前结果。',
    ].join('\n')
    const latest = deps.getWorks().find((w) => w.id === work.id) ?? work
    deps.deliverToRole(latest, text, {
      auto: true,
      ...(latest.delivery ? { delivery: latest.delivery } : {}),
    })
  }

  const startLoop = (work: WorkSession): void => {
    const cfg = turn
    if (!cfg) {
      patch(work.id, (w) => ({ ...w, status: 'error', lastIssue: '没有可用的轮次配置（模型/沙箱未就绪）' }))
      reportAbnormal(work, '没有可用的轮次配置（模型/沙箱未就绪）', 'unavailable')
      return
    }
    const handle: RunHandle = {
      runId: crypto.randomUUID(),
      ctrl: new AbortController(),
      injections: [],
      stopRequested: false,
      pauseRequested: false,
      hostAborted: false,
      delivered: false,
      startedAt: Date.now(),
    }
    running.set(work.id, handle)
    patch(work.id, (w) => ({ ...w, status: 'running', runningSince: handle.startedAt, lastActiveAt: handle.startedAt }))

    void drive(cfg, work, handle)
  }

  const drive = async (cfg: WorkTurnConfig, work: WorkSession, handle: RunHandle): Promise<void> => {
    let outcome: WorkRunOutcome
    try {
      // Images / file bodies forwarded by the role must be restored together with the work history, otherwise work sees only file names.
      const [images, files] = await Promise.all([
        loadImagesFor(work.messages),
        loadAttachTexts(work.messages),
      ])
      outcome = await runWorkTask({
        system: deps.buildSystem(work.roleId, cfg.apiAdditions),
        workId: work.id,
        messages: work.messages,
        images,
        files,
        tools: createExecuteTools(workSandbox(cfg, work)),
        provider: cfg.provider,
        model: cfg.model,
        ...(cfg.effort ? { effort: cfg.effort } : {}),
        contextWindow: cfg.contextWindow,
        signal: handle.ctrl.signal,
        onEvent: (e) => {
          if (e.type === 'tool-call' && e.name === 'execute') {
            const title = executeTitleOf(e.args)
            patch(work.id, (w) => ({
              ...w,
              execTrace: [...w.execTrace, { at: Date.now(), title }].slice(-30),
            }))
          }
          deps.onEvent?.(work.id, handle.runId, e)
        },
        // The live ledger is updated after each completed request, so the right panel need not wait for the whole loop to close.
        onUsage: (usage) => {
          patch(work.id, (w) => ({ ...w, runUsage: usage, lastActiveAt: Date.now() }))
        },
        injections: {
          pull: () => {
            const item = handle.injections.shift()
            return item ? { text: item.text, commit: () => appendMessage(work.id, item.message) } : null
          },
          flush: (ps) => flushParts(work.id, ps),
          /*
           * The task message must not land at send time: this round may still have unflushed parts;
           * landing first becomes "user task before assistant reply", and the prefix forks on the next
           * history restore. Here we append after flush completes, keeping the persisted order consistent
           * with the actual send order.
           */
          append: (injection) => injection.commit?.(),
        },
        ...(deps.stream ? { stream: deps.stream } : {}),
      })
    } catch (err) {
      outcome = {
        status: 'error',
        delivery: null,
        parts: [{ type: 'notice', level: 'warn', text: err instanceof Error ? err.message : 'work 执行失败' }],
        usage: null,
        error: err instanceof Error ? err.message : 'work 执行失败',
      }
    }
    finishRun(work, handle, outcome)
  }

  const finishRun = (work: WorkSession, handle: RunHandle, outcome: WorkRunOutcome): void => {
    running.delete(work.id)
    const exists = deps.getWorks().some((w) => w.id === work.id)
    if (!exists) {
      deps.onRunEnd?.(work.id, handle.runId)
      return
    }
    const issue =
      outcome.error ??
      (handle.pauseRequested
        ? '已暂停，等待再次启动'
        : handle.stopRequested
          ? handle.stopStatement
            ? '用户终止：' + handle.stopStatement
            : '被 role 强制停止'
          : outcome.status === 'interrupted'
            ? '任务被中止，没有交付'
            : outcome.status === 'incomplete'
              ? '输出提前结束，交付可能不完整'
              : undefined)
    const status: WorkStatus = handle.pauseRequested
      ? 'paused'
      : handle.stopRequested
        ? 'stopped'
        : outcome.status === 'complete' || outcome.status === 'incomplete'
          ? 'idle'
          : outcome.status
    const nextRuns = work.runs + (outcome.status === 'complete' || outcome.status === 'incomplete' ? 1 : 0)
    const nextRuntimeMs = work.runtimeMs + Math.max(0, Date.now() - handle.startedAt)
    patch(work.id, (w) => ({
      ...w,
      status,
      runs: nextRuns,
      runningSince: undefined,
      runtimeMs: nextRuntimeMs,
      runUsage: undefined,
      ...(outcome.delivery && !handle.delivered ? { lastDelivery: outcome.delivery } : {}),
      ...(issue ? { lastIssue: issue } : {}),
    }))
    if (outcome.parts.length) flushParts(work.id, outcome.parts, outcome.usage ?? undefined)
    /*
     * Injections still queued at close have no chance to enter the jump boundary again: persist them
     * in the order "assistant closes first, then user task", at least not reversing the task and the
     * already-sent reply; next round's send can keep processing them.
     */
    for (const pending of handle.injections.splice(0)) appendMessage(work.id, pending.message)
    deps.onRunEnd?.(work.id, handle.runId)

    /*
     * Forced wake-up for an unsubmitted task: when the model closes normally / output is incomplete,
     * as long as the task is still open, the reminder lands in history as a new user message and
     * another round runs. At most 5 times per task; on the 6th close still unsubmitted, report as
     * abnormal and stop looping infinitely. Active stop / cascade interruption do not wake.
     */
    const latestAfterRun = deps.getWorks().find((w) => w.id === work.id) ?? work
    const openTask = latestAfterRun.task?.status === 'open' ? latestAfterRun.task : null
    const canWake =
      !handle.stopRequested &&
      !handle.hostAborted &&
      (outcome.status === 'complete' || outcome.status === 'incomplete')
    if (openTask && canWake) {
      if (openTask.forceWakes < MAX_TASK_FORCE_WAKES) {
        const attempt = openTask.forceWakes + 1
        patch(work.id, (w) =>
          w.task && w.task.status === 'open'
            ? { ...w, task: { ...w.task, forceWakes: attempt }, lastActiveAt: Date.now() }
            : w,
        )
        appendMessage(work.id, {
          id: crypto.randomUUID(),
          role: 'user',
          parts: [{ type: 'text', text: taskWakeReminder(openTask, attempt, MAX_TASK_FORCE_WAKES) }],
          ts: Date.now(),
        })
        const latest = deps.getWorks().find((w) => w.id === work.id)
        if (latest) startLoop(latest)
        return
      }
      patch(work.id, (w) => ({
        ...w,
        status: 'error',
        lastIssue: 'task 连续 ' + MAX_TASK_FORCE_WAKES + ' 次强制唤醒仍未提交',
      }))
      reportAbnormal(latestAfterRun, 'task 连续 ' + MAX_TASK_FORCE_WAKES + ' 次强制唤醒仍未提交', 'incomplete')
      return
    }

    // host.send is the main path; if missed, the last body segment is auto-returned (marked auto), the role can still close.
    if (!handle.delivered && !handle.stopRequested && outcome.delivery && outcome.status !== 'interrupted' && outcome.status !== 'error') {
      const latest = deps.getWorks().find((w) => w.id === work.id) ?? work
      deps.deliverToRole(latest, outcome.delivery, {
        auto: true,
        ...(latest.delivery ? { delivery: latest.delivery } : {}),
      })
    }

    /*
     * Abnormal termination is separated from "user/role active stop": active stop is already handled
     * by stopWithStatement / api.stop (the latter explicitly does not notify the role); only errors,
     * non-active interruption, incomplete output, or failure to start are auto-reported by the
     * system, so the stop operation does not in turn activate the role. hostAborted is the cascade
     * interruption on role stop / page unload, also excluded.
     */
    if (
      !handle.stopRequested &&
      !handle.hostAborted &&
      (outcome.status === 'error' || outcome.status === 'interrupted' || outcome.status === 'incomplete')
    ) {
      const latest = deps.getWorks().find((w) => w.id === work.id) ?? work
      reportAbnormal(
        latest,
        issue ?? (outcome.status === 'error' ? 'work 执行失败' : '任务被中止，没有交付'),
        outcome.status,
      )
    }
  }

  /** The single entry for creating work: api.create and "safe reclaim after context full" share the same validation */
  const createWork = (input?: WorkCreateInput): WorkCallResult => {
    const raw = input?.name?.trim()
    if (raw && !NAME_PATTERN.test(raw)) {
      return { ok: false, error: 'work 名不合法：1–32 字，不能含 / \\ : * ? " < > |' }
    }
    const name = raw || defaultWorkName(deps.getWorks())
    if (deps.getWorks().some((w) => w.name === name)) {
      return { ok: false, error: '已经有一个叫「' + name + '」的 work；换一个名字。' }
    }
    const now = Date.now()
    const link = deps.link?.()
    const work: WorkSession = {
      id: crypto.randomUUID(),
      name,
      roleId: deps.roleId,
      roleConversationId: deps.roleConversationId,
      ...(input?.nodeId?.trim() ? { nodeId: input.nodeId.trim() } : {}),
      status: 'idle',
      runs: 0,
      createdAt: now,
      lastActiveAt: now,
      runtimeMs: 0,
      systemPrompt: deps.buildSystem(deps.roleId, turn?.apiAdditions),
      messages: [],
      execTrace: [],
      ...(link ? { link } : {}),
    }
    save(work)
    /*
     * The receipt must match the ledger: setWorks is a silent no-op when "the conversation is not in
     * the current store"; previously it still returned ok:true here, and the role holding the id
     * immediately list/send got WORK_NOT_FOUND. Now it reads back on the spot after persisting;
     * invisible reports failure, so the role knows what to fix is the channel, not the id.
     */
    if (!deps.getWorks().some((w) => w.id === work.id)) {
      return {
        ok: false,
        code: 'WORK_CREATE_FAILED',
        error: 'work 没有落进当前会话账本（work.create 未生效）；先确认 role 会话仍在 store 里，再重试。',
      }
    }
    return { ok: true, id: work.id, name: work.name }
  }

  const api = {
    list: (): WorkSummary[] =>
      deps.getWorks().map((w) => {
        const contextTokens = workContextTokens(w)
        return {
          id: w.id,
          name: w.name,
          ...(w.nodeId ? { nodeId: w.nodeId } : {}),
          status: w.status,
          runs: w.runs,
          runtimeMs: w.runtimeMs + (w.runningSince ? Math.max(0, Date.now() - w.runningSince) : 0),
          lastActiveAt: w.lastActiveAt,
          contextTokens,
          contextLimit: WORK_CONTEXT_LIMIT,
          reusable: contextTokens < WORK_CONTEXT_LIMIT,
        }
      }),

    status: (id: string): WorkStatusResult | { error: string } => {
      const w = find(id)
      if (!w) return { error: '没有 id 为「' + id + '」的 work；先 work.list() 看 id 与显示名。' }
      const contextTokens = workContextTokens(w)
      return {
        id: w.id,
        name: w.name,
        ...(w.nodeId ? { nodeId: w.nodeId } : {}),
        status: w.status,
        runs: w.runs,
        runtimeMs: w.runtimeMs + (w.runningSince ? Math.max(0, Date.now() - w.runningSince) : 0),
        lastActiveAt: w.lastActiveAt,
        contextTokens,
        contextLimit: WORK_CONTEXT_LIMIT,
        reusable: contextTokens < WORK_CONTEXT_LIMIT,
        recentExecutes: w.execTrace.slice(-20),
        ...(w.task ? { task: w.task } : {}),
        ...(w.lastDelivery ? { lastDelivery: w.lastDelivery } : {}),
        ...(w.lastIssue ? { lastIssue: w.lastIssue } : {}),
      }
    },

    stop: (id: string): WorkCallResult => {
      const w = find(id)
      if (!w) return { ok: false, error: '没有 id 为「' + id + '」的 work' }
      const handle = running.get(w.id)
      if (!handle) return { ok: false, error: '「' + w.name + '」当前没有在跑' }
      handle.stopRequested = true
      handle.ctrl.abort()
      return { ok: true, id: w.id, name: w.name, status: 'stopped' }
    },

    create: (input?: WorkCreateInput): WorkCallResult => createWork(input),

    kill: (id: string): WorkCallResult => {
      const w = find(id)
      if (!w) return { ok: false, error: '没有 id 为「' + id + '」的 work' }
      // Deletion discards in-flight round products and unsubmitted tasks: reject first, delete after close or explicit stop.
      if (running.has(w.id)) {
        return { ok: false, error: 'work「' + w.name + '」正在运行；先等它收口或 stop，再删除。' }
      }
      if (taskIsOpen(w.task)) {
        return {
          ok: false,
          error: 'work「' + w.name + '」还有未提交的 task「' + w.task!.title + '」；先完成并 task.submit，再删除。',
        }
      }
      deps.setWorks((prev) => prev.filter((x) => x.id !== w.id))
      return { ok: true, id: w.id, name: w.name, status: 'stopped' }
    },

    send: (input: WorkSendInput): WorkCallResult => {
      let w = find(input.id)
      if (!w) {
        // id is the primary criterion; the display name falls back only when exactly one work shares the name, duplicate names are rejected, avoiding silently sending to the wrong person.
        const key = String(input.id ?? '').trim()
        const named = key ? deps.getWorks().filter((x) => x.name === key) : []
        if (named.length === 1) w = named[0]
        else if (named.length > 1) return { ok: false, code: 'WORK_NOT_FOUND', error: '有 ' + named.length + ' 个 work 都叫「' + key + '」，不能按名字猜；用 work.list() 里的 id。' }
      }
      if (!w) {
        return {
          ok: false,
          code: 'WORK_NOT_FOUND',
          error: '没有 id 为「' + input.id + '」的 work；先 work.list() 看 id 与显示名。',
        }
      }
      const text = (input.text ?? '').trim()
      /*
       * Work node binding: explicit nodeId first, then capture from `node=<uuid>` in the task body
       * (that is how content-generation instructions are written), finally reuse the node already
       * bound to the work. Work's exam / tmp are all assembled per it; unbound means truly no
       * capability, not handing an empty shell that fails on every call.
       */
      const nodeFromText = text.match(
        /node\s*=\s*["']?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/,
      )?.[1]
      const nodeFromWorkflow = input.workflow?.params?.node ?? input.workflow?.params?.nodeId
      const boundNodeId =
        input.nodeId?.trim() ||
        nodeFromText ||
        (typeof nodeFromWorkflow === 'string' && nodeFromWorkflow.trim() ? nodeFromWorkflow.trim() : undefined) ||
        w.nodeId
      if (boundNodeId && boundNodeId !== w.nodeId) {
        patch(w.id, (cur) => ({ ...cur, nodeId: boundNodeId }))
        w = { ...w, nodeId: boundNodeId }
      }
      /*
       * Original-word pass-through: the original text of messages in `refMessageIds` is carried over
       * verbatim by the host (the role cannot change it), `text` is supplement only. `messageId` is the
       * single-message legacy criterion, merged into the same channel, old prompts stay valid.
       */
      const refIds = normalizeRefMessageIds({ refMessageIds: input.refMessageIds, messageId: input.messageId })
      const quoted: ConversationMessage[] = []
      for (const id of refIds) {
        const message = deps.roleMessage(id)
        if (!message) {
          /* Reference not found ≠ empty dispatch: the old WORK_SEND_EMPTY code made the role add a body and retry, still failing */
          return { ok: false, code: 'WORK_REF_NOT_FOUND', error: '当前 role 会话里找不到消息「' + id + '」；refMessageIds 只能引用本会话的消息 id，不确定就把用户原话写进 text 再派单。' }
        }
        quoted.push(message)
      }
      /*
       * The role may also not rewrite the body and just bring the user's original words through
       * refMessageIds: then node=… is in the referenced message. Scan once more, otherwise the work has
       * a task but no node, and exam / tmp go empty again.
       */
      if (!w.nodeId) {
        const quotedText = quoted
          .flatMap((m) => m.parts)
          .map((p) => (p.type === 'text' ? p.text : ''))
          .join('\n')
        const fromQuoted = quotedText.match(
          /node\s*=\s*["']?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/,
        )?.[1]
        if (fromQuoted) {
          patch(w.id, (cur) => ({ ...cur, nodeId: fromQuoted }))
          w = { ...w, nodeId: fromQuoted }
        }
      }
      if (!text && !quoted.length && !input.workflow) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY',
          error: 'work.send 需要 text、refMessageIds/messageId 或 workflow 之一（只转原话也要给 refMessageIds）。',
        }
      }

      let workflowTask: WorkSession['task']
      if (input.workflow) {
        const workflowId = input.workflow.id.trim()
        if (!workflowId) return { ok: false, error: 'work.send 的 workflow 需要 id' }
        if (workflowId === 'compact') {
          return { ok: false, error: 'work 不承接压缩上下文；压缩只属于 role 会话。' }
        }
        if (taskIsOpen(w.task)) {
          return {
            ok: false,
            code: 'WORK_HAS_UNSUBMITTED_TASK',
            error: 'work「' + w.name + '」还有未提交的 task「' + w.task!.title + '」；先完成并 task.submit，再派新工作流。',
          }
        }
        const def = deps.resolveWorkflow?.(workflowId) ?? null
        if (!def) return { ok: false, error: '当前 Agent 没有引用工作流「' + workflowId + '」' }
        const built = taskFromWorkflow(def, input.workflow.params, crypto.randomUUID())
        if (!built.ok) return { ok: false, error: built.error }
        workflowTask = built.task
      }

      /*
       * Context full at 100k: the work layer does not compact, it can only retire. Before deletion it
       * must confirm the work is not running and has no unsubmitted task — both are discarded with the
       * deletion. When safe, delete the old and create the new; this dispatch lands on the new work
       * (name kept, receipt id is new); when unsafe, reject, and let the role close/submit or stop
       * explicitly first.
       */
      let recycledFrom: string | undefined
      const contextTokens = workContextTokens(w)
      if (contextTokens >= WORK_CONTEXT_LIMIT) {
        if (running.has(w.id)) {
          return {
            ok: false,
            code: 'WORK_FULL_IN_PROGRESS',
            error:
              'work「' + w.name + '」上下文已到 100k 且正在运行；为避免丢进度，先等它收口或 stop，再派新任务。',
          }
        }
        if (taskIsOpen(w.task)) {
          return {
            ok: false,
            code: 'WORK_HAS_UNSUBMITTED_TASK',
            error:
              'work「' + w.name + '」上下文已到 100k 且还有未提交的 task「' + w.task!.title + '」；先完成并 task.submit，系统才能安全换新 work。',
          }
        }
        const old = w
        deps.setWorks((prev) => prev.filter((cur) => cur.id !== old.id))
        const created = createWork({
          name: old.name,
          ...(old.nodeId ? { nodeId: old.nodeId } : {}),
        })
        if (!created.ok) return created
        const fresh = find(created.id!)
        if (!fresh) return { ok: false, code: 'WORK_DISPATCH_FAILED', error: '换新 work 失败，请重试' }
        recycledFrom = old.id
        w = fresh
      }

      if (workflowTask) {
        // Persist the task before the message: once the message enters history, the model sees the matching list.
        patch(w.id, (cur) => ({ ...cur, task: workflowTask, lastActiveAt: Date.now() }))
      }

      /*
       * Source context: bound by Runtime in this round's loop (which channel called this round).
       * Snapshotted to WorkSession.origin at dispatch; afterward every work host.send carries it back
       * verbatim, so the role always knows "which channel this task should go back to" — no longer
       * guessing from the latest inbound message.
       */
      const boundOrigin: WorkOriginContext | null =
        deps.originOf?.() ?? null
      const origin: WorkOriginContext =
        boundOrigin ?? {
          channel: 'user',
          replyMode: input.replyMode === 'internal_assist' ? 'internal_assist' : 'user_facing',
        }
      if (w.origin?.channel !== origin.channel || w.origin?.originMessageId !== origin.originMessageId) {
        patch(w.id, (cur) => ({ ...cur, origin }))
      }

      const roleName = deps.roleName?.trim() || deps.roleId
      const taskNote = workflowTask ? taskBriefOf(workflowTask) : ''
      const workflowHint = workflowTask
        ? '【本任务的 task 已由工作流「' +
          workflowTask.title +
          '」落好，上面的清单就是唯一任务；这段正文只是补充，不要再 task.create 另建一条。】\n'
        : ''
      /*
       * Two-block body (see roleWork/inboundBody): user original words first (rendered verbatim by the
       * host, the role cannot change them), role supplement after. The role can still dispatch even if
       * it forgets the supplement; work just sees the pure original words.
       */
      const body = buildWorkInboundBody({
        roleText:
          workflowHint +
          (text || (workflowTask && !quoted.length ? '执行工作流「' + workflowTask.title + '」。' : '')),
        roleName,
        referenced: quoted,
        taskNote,
      })
      const task: ConversationMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        parts: [{ type: 'text', text: body }],
        ts: Date.now(),
        channel: {
          channel: 'work',
          from: { kind: 'role', id: deps.roleId, name: roleName },
          to: { kind: 'work', id: w.id, name: w.name },
          ts: Date.now(),
          envelopeId: crypto.randomUUID(),
          originContext: origin,
          replyMode: origin.replyMode,
        },
        // Merge in all referenced messages' attachments: work must read the user's images / files directly, no need to ask the role again.
        ...(quoted.some((m) => m.images?.length)
          ? { images: quoted.flatMap((m) => m.images ?? []) }
          : {}),
        ...(quoted.some((m) => m.files?.length)
          ? { files: quoted.flatMap((m) => m.files ?? []) }
          : {}),
        ...(input.images?.length ? { images: input.images } : {}),
        ...(input.files?.length ? { files: input.files } : {}),
      }
      const handle = running.get(w.id)
      deps.appendOutbound(w, body, { ...(quoted[0] ? { quoteMessageId: quoted[0].id } : {}) })
      const recycled = recycledFrom ? { recycledFrom } : {}
      if (handle) {
        // Running: the task message cannot land first, it queues with the injection; append at the jump boundary after the current parts flush.
        // otherwise this already-sent assistant message gets pushed behind the new task, and the prefix forks mid-way on the next history rebuild.
        handle.injections.push({ text: body, message: task })
        patch(w.id, (cur) => ({ ...cur, lastActiveAt: Date.now() }))
        return { ok: true, id: w.id, name: w.name, mode: 'queued', ...recycled }
      }
      appendMessage(w.id, task)
      const latest = deps.getWorks().find((cur) => cur.id === w.id)
      startLoop(latest ?? { ...w, messages: [...w.messages, task] })
      return { ok: true, id: w.id, name: w.name, mode: 'started', ...recycled }
    },
  }

  return {
    api,
    setTurn: (config) => {
      turn = config
    },
    abortAll: () => {
      for (const h of running.values()) {
        h.hostAborted = true
        h.ctrl.abort()
      }
    },
    hasRunning: () => running.size > 0,

    pause: (id: string): WorkCallResult => {
      const w = find(id)
      if (!w) return { ok: false, error: '没有 id 为「' + id + '」的 work' }
      const handle = running.get(w.id)
      if (!handle) return { ok: false, error: '「' + w.name + '」当前没有在跑' }
      handle.pauseRequested = true
      handle.stopRequested = true
      handle.ctrl.abort()
      return { ok: true, id: w.id, name: w.name, status: 'paused' }
    },

    start: (id: string, text?: string): WorkCallResult => {
      const w = find(id)
      if (!w) return { ok: false, error: '没有 id 为「' + id + '」的 work' }
      if (running.has(w.id)) return { ok: false, error: '「' + w.name + '」正在运行，不需要再次启动' }
      const body =
        text?.trim() ||
        '继续上一轮未完成的部分。先 api.task.list() 查看未提交的 todo，按原目标接着做；完成后照常回传交付。'
      const task: ConversationMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        parts: [{ type: 'text', text: body }],
        ts: Date.now(),
      }
      appendMessage(w.id, task)
      const latest = deps.getWorks().find((cur) => cur.id === w.id)
      startLoop(latest ?? { ...w, messages: [...w.messages, task] })
      return { ok: true, id: w.id, name: w.name, mode: 'started' }
    },

    stopWithStatement: (id: string, statement: string): WorkCallResult => {
      const w = find(id)
      if (!w) return { ok: false, error: '没有 id 为「' + id + '」的 work' }
      const text = statement.trim()
      if (!text) return { ok: false, error: '终止声明不能为空；不写声明只能强制终止' }
      const handle = running.get(w.id)
      if (handle) {
        handle.stopStatement = text
        handle.stopRequested = true
        handle.ctrl.abort()
      } else {
        patch(w.id, (cur) => ({
          ...cur,
          status: 'stopped',
          runningSince: undefined,
          lastActiveAt: Date.now(),
          lastIssue: '用户终止：' + text,
        }))
      }
      const latest = deps.getWorks().find((x) => x.id === w.id) ?? w
      deps.deliverToRole(
        latest,
        [
          '【用户终止 work】',
          'work「' + w.name + '」' + (handle ? '的当前 loop 已关闭。' : '已被终止（当前没有在跑的 loop）。'),
          '终止声明：' + text,
          '已有上下文仍然保留；请根据这条声明决定后续安排，必要时给用户一句收口说明。',
        ].join('\n'),
        {},
      )
      return { ok: true, id: w.id, name: w.name, status: 'stopped' }
    },
  }
}

/** Read context occupancy from the work history: prefer the live runUsage, then the latest assistant message carrying usage */
export function workContextTokens(w: WorkSession): number {
  const live = w.runUsage?.contextTokens
  if (typeof live === 'number' && live > 0) return live
  for (let i = w.messages.length - 1; i >= 0; i--) {
    const used = w.messages[i]?.usage?.contextTokens
    if (typeof used === 'number' && used > 0) return used
  }
  // No server usage at all (local fake stream / some relays): coarse char estimate; err large rather than small, avoiding mistakenly reusing a full context.
  const body = w.messages.map((m) => m.parts.map(partTextOf).join('\n')).join('\n')
  return countTokens(w.systemPrompt) + countTokens(body)
}

function partTextOf(part: AgentPart): string {
  switch (part.type) {
    case 'text':
    case 'thinking':
    case 'notice':
    case 'prompt-module':
    case 'channel-message':
      return part.text
    case 'tool':
      return part.args + '\n' + part.result
    case 'web':
      return JSON.stringify(part.call)
    default:
      return ''
  }
}

function executeTitleOf(args: string): string {
  try {
    const parsed = JSON.parse(args) as { description?: unknown }
    const title = typeof parsed.description === 'string' ? parsed.description.trim() : ''
    return title || 'execute'
  } catch {
    return 'execute'
  }
}


