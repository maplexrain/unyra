/**
 * Host manager for works: one instance per role conversation (held by useAgent per conversationId, survives across turns).
 *
 * - Role side calls list/status/stop/create/kill/send via WorkSandboxApi;
 * - work side has only HostSandboxApi: host.send writes the delivery back to the role's Work channel;
 * - multiple works run concurrently; one work runs a single turn at a time, send during a run injects at turn boundaries;
 * - a work has no persona and no role context; the system prompt is rebuilt each turn by buildSystem, no creation-time snapshot.
 *
 * The session ledger lives on Conversation.works (persisted with chat.json, gone when the role conversation is deleted);
 * the manager keeps only in-memory state: running handles, injection queue. After the process is killed, running resets to
 * interrupted (normalized on registry load); the injection queue dies with the process.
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
import { currentWorkflowDefaultContext } from './workflowDefaults'
import type { WorkflowDefinition } from '../workflow/types'
import { loadImagesFor } from '../../learn/images'
import { loadAttachTexts } from '../../learn/agent/transfer'

const NAME_PATTERN = /^[^\s/\\:*?"<>|]{1,32}$/
/** Max times an unsubmitted task force-wakes its work */
const MAX_TASK_FORCE_WAKES = 5
/**
 * Reusable context cap (tokens) for a work. Once reached, no more dispatch; `send` recycles
 * old into new when safe. The work layer has no compaction: a full context can only be retired; a summary cannot be stuffed back into the same work.
 */
export const WORK_CONTEXT_LIMIT = 100_000

/**
 * Ledger entry for one message a work sends back to role: all protocol fields besides the body.
 * Collected into one type because the manager and learn/ops/host implementations must stay isomorphic
 * (else admin and runtime faces diverge); one shared shape beats hand-written object literals on both sides.
 */
export interface WorkDeliveryMeta {
  quoteMessageId?: string
  auto?: boolean
  extra?: ChannelExtra
  delivery?: DeliveryRecord
  /** Reply kind: delivery (default) / discuss / handoff */
  kind?: 'delivery' | 'discuss' | 'handoff'
  /** Internal note for role (why this was done, what was worked around) */
  internalNotes?: string
  /** Source channel bound at dispatch; carried along by the work, role routes by it */
  originContext?: WorkOriginContext
}

export interface WorkTurnConfig {
  sandbox: Parameters<typeof createExecuteTools>[0]
  provider: ResolvedProvider
  model: string
  effort?: ReasoningEffort
  contextWindow: number
  /**
   * The work's api.ask: the work layer does not go through the role's mind, but a question must
   * land in its current channel under the role's identity. Injected by host; else falls back to the role's own sandbox ask (shorter-lived, not recommended).
   */
  ask?: (workId: string, form: AskFormPayload, signal: AbortSignal) => Promise<unknown>
  /** This turn's own work memory (isolated by work id); injected by the host */
  memory?: (workId: string) => MemoryOps
  /**
   * Build the exam group fresh for the work's bound node. The role-turn's exam belongs only to the
   * role's current node and cannot be reused; when the work node differs or the turn starts with no node, rebuild here by work.nodeId.
   */
  examFor?: (nodeId: string) => Parameters<typeof createExecuteTools>[0]['exam']
  /** Build the tmp scope fresh for the work's bound node; falls back to the role-turn's when not injected */
  tmpFor?: (nodeId: string) => Parameters<typeof createExecuteTools>[0]['tmp']
  /** API groups added beyond the work's built-in face (see AgentProfile.apiAdditions) */
  apiAdditions?: readonly string[]
}

export interface WorkManagerDeps {
  roleId: AgentProfileId
  /** External agent's work keeps only the built-in API face; extra capabilities go via apiAdditions */
  external?: boolean
  /** Role display name: written into Work-channel metadata so model/UI are not left with only the role id */
  roleName?: string
  roleConversationId: string
  goalId?: string
  getWorks: () => WorkSession[]
  setWorks: (update: (prev: WorkSession[]) => WorkSession[]) => void
  /** System prompt rebuilt each turn from the current prompt-file order (no persona); second arg is entity-added API groups */
  buildSystem: (roleId: AgentProfileId, apiAdditions?: readonly string[]) => string
  /** Find a user message by messageId in the role conversation (for forwarding) */
  roleMessage: (messageId: string) => ConversationMessage | null
  /** Record an outbound work-channel message in the role's channel log */
  appendOutbound: (work: WorkSession, text: string, meta: WorkDeliveryMeta) => void
  /** host.send / auto fallback: write the delivery back to role (host handles channel write + injection/turn start) */
  deliverToRole: (work: WorkSession, text: string, meta: WorkDeliveryMeta) => void
  /**
   * Source channel of this loop (Runtime-bound): snapshotted to WorkSession.origin at dispatch,
   * carried back verbatim when the work replies. Falls back to the work's own link snapshot when the host does not inject it.
   */
  originOf?: () => WorkOriginContext | null
  /** Resolve a workflow via the role's registry; without this, send with a workflow fails */
  resolveWorkflow?: (id: string) => WorkflowDefinition | null
  /** Strong channel link of the current conversation (snapshotted at work creation; decides which channel the panel appears in) */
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
  /** UI only: pause the current turn, keep work and task; status becomes paused, resumable via start. */
  pause(id: string): WorkCallResult
  /** UI only: send a continuation instruction to a paused/stopped/idle work and restart it. */
  start(id: string, text?: string): WorkCallResult
  /**
   * UI only: stop with a termination statement. Closes the current loop first, then sends the
   * statement to role as a Work-channel message and activates it; without a statement, callers should use api.stop (force stop, no role notice).
   */
  stopWithStatement(id: string, statement: string): WorkCallResult
}

interface PendingInjection {
  text: string
  /** Injected task message: appended after the current parts flush, preserving true user/assistant order */
  message: ConversationMessage
}

interface RunHandle {
  runId: string
  ctrl: AbortController
  /** Extra instructions role adds during a run, queued together with the task message */
  injections: PendingInjection[]
  stopRequested: boolean
  /** User-written termination statement; when present, the closing note says "user terminated", not role-forced stop */
  stopStatement?: string
  /** UI pause: stop this turn but keep work and task; closing status recorded as paused */
  pauseRequested: boolean
  /** Interruption from host-level cascade stop (role stop / unload); do not report back to role */
  hostAborted: boolean
  /** Whether this turn already did an explicit host.send */
  delivered: boolean
  startedAt: number
}

export function createWorkManager(deps: WorkManagerDeps): WorkManager {
  const running = new Map<string, RunHandle>()
  let turn: WorkTurnConfig | null = null

  const save = (next: WorkSession): void => {
    deps.setWorks((prev) => (prev.some((w) => w.id === next.id) ? prev.map((w) => (w.id === next.id ? next : w)) : [...prev, next]))
  }

  /** id is the primary key; display name only falls back in send when exactly one work shares it */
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
      if (!work) return { ok: false, code: 'WORK_NOT_FOUND', error: 'This work has been deleted' }
      const text = input.text.trim()
      if (!text) return { ok: false, code: 'WORK_SEND_EMPTY', error: 'host.send requires text' }

      /*
       * Reply kind decides whether it counts as a "delivery": discuss (discuss / rebut / ask) and
       * handoff (cannot do it, request handoff) both go back into role's context, but must **not** set
       * handle.delivered true, else role thinks the task closed and the user never gets a final answer.
       */
      const kind = input.kind === 'discuss' || input.kind === 'handoff' ? input.kind : 'delivery'
      if (kind === 'handoff' && !input.handoff?.missingCapability?.trim()) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY',
          error: 'kind: "handoff" must include handoff.missingCapability: state which capability is missing so role knows what to fill in.',
        }
      }

      /*
       * Merge delivery into the reply (input strictly validated at call site, not in prompt): a failure
       * returns a structured error code right away, so the model fixes one rexecute; on pass it merges with this work's
       * cumulative ledger and appends the manifest, so role knows it can forward via chat.send({ deliveryFrom }).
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
      // A single message carries only this diff; work.delivery keeps the cumulative ledger, so old items do not resurrect when role forwards.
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
        // discuss / handoff are progress on this line only: they do not overwrite the previous delivery body nor change delivered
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
                'No delivery ledger this time: role only receives the body and the file list is empty. If you wrote files this round, add their paths in delivery.files and send the delivery message again.',
              ],
            }
          : {}),
        ...(kind !== 'delivery' ? { kind } : {}),
      }
    },
  })

  const workSandbox = (cfg: WorkTurnConfig, work: WorkSession) => {
    /*
     * The apiBrief in the prompt and the actual facade must match: with no bound node the exam group
     * is not assembled, so the capability face must drop it in sync — otherwise it is "prompt says yes, api.exam unreachable" again.
     */
    const allow = workRuntimeApiAllow(deps.roleId, cfg.apiAdditions, { sharedOnly: deps.external })
    const effectiveAllow = work.nodeId ? allow : allow.filter((group) => group !== 'exam')
    return {
    ...cfg.sandbox,
    /*
     * exam / tmp are rebuilt by **this work's node**, not reused from the role-turn snapshot:
     * the role turn may not be looking at a node, while the work task body explicitly states node=….
     * With no bound node, tmp falls back to the stable `work:<id>` scope, so it at least does not vanish when the role switches nodes.
     */
    ...(work.nodeId && cfg.examFor ? { exam: cfg.examFor(work.nodeId) } : {}),
    ...(cfg.tmpFor ? { tmp: cfg.tmpFor(work.nodeId ?? 'work:' + work.id) } : {}),
    // A work cannot spawn works, send channel messages, or approve external paths; these groups are blocked
    // by apiAllow even if present in the base; the injected fields are cleared here too, so buildApi does not assemble empty shells.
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
    // Like ask, wait uses the work's own run signal: the role turn ended long ago; the role ctrl cannot be its lifeline.
    wait: (ms: number) =>
      new Promise<void>((resolve, reject) => {
        const signal = running.get(work.id)?.ctrl.signal
        if (signal?.aborted) {
          reject(new Error('Wait aborted by user'))
          return
        }
        const timer = setTimeout(() => {
          cleanup()
          resolve()
        }, ms)
        const onAbort = () => {
          cleanup()
          reject(new Error('Wait aborted by user'))
        }
        const cleanup = () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
        }
        signal?.addEventListener('abort', onAbort, { once: true })
      }),
    apiAllow: effectiveAllow,
    apiBrief: apiBriefForGroups(effectiveAllow),
    // The role's node read-only whitelist must not leak into the work: the work stays writable within its own domain face.
    // userInfo is read-only for the work: profile writes still belong to role / user, not the execution layer.
    apiMethods: { userInfo: ['get'] },
    }
  }

  /**
   * System report when a work terminates abnormally: not stopped by user/role on purpose; role must
   * know this turn delivered nothing normal. Goes through a normal Work-channel message: role starts a turn if idle, injects at the boundary if running.
   */
  const reportAbnormal = (work: WorkSession, issue: string, kind: 'error' | 'interrupted' | 'incomplete' | 'unavailable'): void => {
    const label =
      kind === 'error'
        ? 'failed with an error'
        : kind === 'interrupted'
          ? 'was interrupted'
          : kind === 'incomplete'
            ? 'ended abnormally (incomplete output)'
            : 'could not start'
    const text = [
      `[Work terminated abnormally] Work "${work.name}" ${label} this round.`,
      kind === 'incomplete' ? 'The delivered part may be incomplete; verify before relying on it.' : 'No normal delivery this round.',
      `Cause: ${issue}`,
      'Context and completed progress are preserved. Decide accordingly: continue with the same work, switch to another work, or explain the current state to the user first.',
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
      patch(work.id, (w) => ({ ...w, status: 'error', lastIssue: 'No usable turn configuration (model/sandbox not ready)' }))
      reportAbnormal(work, 'No usable turn configuration (model/sandbox not ready)', 'unavailable')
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
      // Images / file bodies forwarded by role must be restored with the work history, else the work only sees file names.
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
        // Update the live ledger after each completed request, so the right panel need not wait for the whole loop to close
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
           * The task message must not be persisted at send time: this turn may still have unflushed parts.
           * Persisting early makes "user task precede assistant reply", and the prefix forks on the next history restore.
           * Append after flush here, so persistence order matches actual send order.
           */
          append: (injection) => injection.commit?.(),
        },
        ...(deps.stream ? { stream: deps.stream } : {}),
      })
    } catch (err) {
      outcome = {
        status: 'error',
        delivery: null,
        parts: [{ type: 'notice', level: 'warn', text: err instanceof Error ? err.message : 'Work execution failed' }],
        usage: null,
        error: err instanceof Error ? err.message : 'Work execution failed',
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
        ? 'Paused, waiting to be started again'
        : handle.stopRequested
          ? handle.stopStatement
            ? 'Stopped by user: ' + handle.stopStatement
            : 'Force-stopped by role'
          : outcome.status === 'interrupted'
            ? 'Task aborted with no delivery'
            : outcome.status === 'incomplete'
              ? 'Output ended early; delivery may be incomplete'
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
     * Injections still queued at closing have no turn boundary left to enter: persist them in the
     * "assistant closes first, then user task" order, at least without reversing task and already-sent replies; next send can pick them up.
     */
    for (const pending of handle.injections.splice(0)) appendMessage(work.id, pending.message)
    deps.onRunEnd?.(work.id, handle.runId)

    /*
     * Force-wake for an unsubmitted task: on normal close / incomplete output, if the task is still
     * open, append the reminder as a new user message and run another turn. At most 5 times per task;
     * a 6th close still unsubmitted is reported abnormal, no infinite loop. Manual stop / cascade abort do not wake.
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
        lastIssue: 'Task still unsubmitted after ' + MAX_TASK_FORCE_WAKES + ' forced wake-ups',
      }))
      reportAbnormal(latestAfterRun, 'Task still unsubmitted after ' + MAX_TASK_FORCE_WAKES + ' forced wake-ups', 'incomplete')
      return
    }

    // host.send is the main path; if missed, the last body is auto-returned (marked auto) so role can still close out.
    if (!handle.delivered && !handle.stopRequested && outcome.delivery && outcome.status !== 'interrupted' && outcome.status !== 'error') {
      const latest = deps.getWorks().find((w) => w.id === work.id) ?? work
      deps.deliverToRole(latest, outcome.delivery, {
        auto: true,
        ...(latest.delivery ? { delivery: latest.delivery } : {}),
      })
    }

    /*
     * Separate abnormal termination from "user/role manual stop": manual stop is already handled by
     * stopWithStatement / api.stop (the latter explicitly does not notify role); only errors, non-manual
     * interrupts, incomplete output, or startup failure are auto-reported, so a stop does not activate role
     * in reverse. hostAborted — cascade abort on role stop / page unload — is excluded too.
     */
    if (
      !handle.stopRequested &&
      !handle.hostAborted &&
      (outcome.status === 'error' || outcome.status === 'interrupted' || outcome.status === 'incomplete')
    ) {
      const latest = deps.getWorks().find((w) => w.id === work.id) ?? work
      reportAbnormal(
        latest,
        issue ?? (outcome.status === 'error' ? 'Work execution failed' : 'Task aborted with no delivery'),
        outcome.status,
      )
    }
  }

  /** Sole entry for creating works: api.create and "safe recycle on full context" share the same validation */
  const createWork = (input?: WorkCreateInput): WorkCallResult => {
    const raw = input?.name?.trim()
    if (raw && !NAME_PATTERN.test(raw)) {
      return { ok: false, error: 'Invalid work name: 1-32 chars, must not contain / \\ : * ? " < > |' }
    }
    const name = raw || defaultWorkName(deps.getWorks())
    if (deps.getWorks().some((w) => w.name === name)) {
      return { ok: false, error: 'A work named "' + name + '" already exists; choose another name.' }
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
     * The receipt must match the ledger: setWorks is a silent no-op when the conversation is not in the
     * current store; previously this still returned ok:true, and role list/send right away hit WORK_NOT_FOUND.
     * Now re-read after persisting; if invisible, report failure so role knows the channel, not the id, needs fixing.
     */
    if (!deps.getWorks().some((w) => w.id === work.id)) {
      return {
        ok: false,
        code: 'WORK_CREATE_FAILED',
        error: 'Work was not persisted to the current session ledger (work.create had no effect); confirm the role session is still in the store, then retry.',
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
      if (!w) return { error: 'No work with id "' + id + '"; call work.list() to see ids and display names.' }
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
      if (!w) return { ok: false, error: 'No work with id "' + id + '"' }
      const handle = running.get(w.id)
      if (!handle) return { ok: false, error: '"' + w.name + '" is not running right now' }
      handle.stopRequested = true
      handle.ctrl.abort()
      return { ok: true, id: w.id, name: w.name, status: 'stopped' }
    },

    create: (input?: WorkCreateInput): WorkCallResult => createWork(input),

    kill: (id: string): WorkCallResult => {
      const w = find(id)
      if (!w) return { ok: false, error: 'No work with id "' + id + '"' }
      // Deletion drops in-flight turn output and unsubmitted tasks: reject first; delete only after close or explicit stop
      if (running.has(w.id)) {
        return { ok: false, error: 'Work "' + w.name + '" is running; wait for it to finish or stop it before deleting.' }
      }
      if (taskIsOpen(w.task)) {
        return {
          ok: false,
          error: 'Work "' + w.name + '" still has an unsubmitted task "' + w.task!.title + '"; complete it and task.submit first, then delete.',
        }
      }
      deps.setWorks((prev) => prev.filter((x) => x.id !== w.id))
      return { ok: true, id: w.id, name: w.name, status: 'stopped' }
    },

    send: (input: WorkSendInput): WorkCallResult => {
      let w = find(input.id)
      if (!w) {
        // id is primary; display name falls back only when exactly one work shares the name; duplicates are rejected to avoid silently messaging the wrong one.
        const key = String(input.id ?? '').trim()
        const named = key ? deps.getWorks().filter((x) => x.name === key) : []
        if (named.length === 1) w = named[0]
        else if (named.length > 1) return { ok: false, code: 'WORK_NOT_FOUND', error: named.length + ' works are named "' + key + '"; cannot guess by name — use the id from work.list().' }
      }
      if (!w) {
        return {
          ok: false,
          code: 'WORK_NOT_FOUND',
          error: 'No work with id "' + input.id + '"; call work.list() to see ids and display names.',
        }
      }
      const text = (input.text ?? '').trim()
      /*
       * Work node binding: explicit nodeId first, then capture `node=<uuid>` from the task body
       * (content-generation instructions write it this way), finally keep the work's bound node. The work's
       * exam / tmp are assembled by it; no binding means truly no capability, not an empty shell that fails on call.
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
       * Verbatim passthrough: the originals of messages in `refMessageIds` are carried over as-is by the
       * host (role cannot alter them); `text` is supplementary only. `messageId` is the legacy single-id form, merged into the same channel so old prompts keep working.
       */
      const refIds = normalizeRefMessageIds({ refMessageIds: input.refMessageIds, messageId: input.messageId })
      const quoted: ConversationMessage[] = []
      for (const id of refIds) {
        const message = deps.roleMessage(id)
        if (!message) {
          /* A missing quoted message is not an empty dispatch: the old WORK_SEND_EMPTY code would make role add a body and retry, still failing */
          return { ok: false, code: 'WORK_REF_NOT_FOUND', error: 'Message "' + id + '" not found in the current role session; refMessageIds can only reference message ids in this session. If unsure, write the user\'s original words into text and dispatch.' }
        }
        quoted.push(message)
      }
      /*
       * Role may pass the user's original text only via refMessageIds without rewriting the body: then
       * node=… lives in the quoted message. Scan once more, else the work has a task but no node, and exam / tmp go empty again.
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
          error: 'work.send requires one of text, refMessageIds/messageId, or workflow (forwarding only the original still needs refMessageIds).',
        }
      }

      let workflowTask: WorkSession['task']
      if (input.workflow) {
        const workflowId = input.workflow.id.trim()
        if (!workflowId) return { ok: false, error: 'work.send workflow requires id' }
        if (workflowId === 'compact') {
          return { ok: false, error: 'Work does not handle context compaction; compaction belongs only to the role session.' }
        }
        if (taskIsOpen(w.task)) {
          return {
            ok: false,
            code: 'WORK_HAS_UNSUBMITTED_TASK',
            error: 'Work "' + w.name + '" still has an unsubmitted task "' + w.task!.title + '"; complete it and task.submit first, then dispatch a new workflow.',
          }
        }
        const def = deps.resolveWorkflow?.(workflowId) ?? null
        if (!def) return { ok: false, error: 'Current agent does not reference workflow "' + workflowId + '"' }
        const built = taskFromWorkflow(def, input.workflow.params, crypto.randomUUID(), Date.now(), currentWorkflowDefaultContext())
        if (!built.ok) return { ok: false, error: built.error }
        workflowTask = built.task
      }

      /*
       * Context full at 100k: the work layer does not compact, only retire. Before deleting, confirm it
       * is not running and has no unsubmitted task — both would be lost with the deletion. When safe, delete
       * old and create new; this dispatch lands on the new work (name kept, receipt id is new); when unsafe, reject so role closes/submits or stops explicitly first.
       */
      let recycledFrom: string | undefined
      const contextTokens = workContextTokens(w)
      if (contextTokens >= WORK_CONTEXT_LIMIT) {
        if (running.has(w.id)) {
          return {
            ok: false,
            code: 'WORK_FULL_IN_PROGRESS',
            error:
              'Work "' + w.name + '" context reached 100k and is still running; to avoid losing progress, wait for it to finish or stop it before dispatching a new task.',
          }
        }
        if (taskIsOpen(w.task)) {
          return {
            ok: false,
            code: 'WORK_HAS_UNSUBMITTED_TASK',
            error:
              'Work "' + w.name + '" context reached 100k and still has an unsubmitted task "' + w.task!.title + '"; complete it and task.submit so the system can safely recycle the work.',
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
        if (!fresh) return { ok: false, code: 'WORK_DISPATCH_FAILED', error: 'Failed to recycle work; please retry' }
        recycledFrom = old.id
        w = fresh
      }

      if (workflowTask) {
        // Persist the task before the message: once the message enters history, the model can see its manifest
        patch(w.id, (cur) => ({ ...cur, task: workflowTask, lastActiveAt: Date.now() }))
      }

      /*
       * Origin context: bound by Runtime in this loop (which channel called this turn). Snapshotted to
       * WorkSession.origin at dispatch; every later work host.send carries it back verbatim, so role always
       * knows "which channel this task should reply to" — no longer guessing from the latest inbound message.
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
        ? '[This task\'s todo list was already created by workflow "' +
          workflowTask.title +
          '"; the list above is the only task — the text below is supplementary, do not call task.create again.]\n'
        : ''
      /*
       * Two-block body (see roleWork/inboundBody): user original first (rendered as-is by host, role cannot
       * alter it), role supplement after. Dispatch works even if role forgot the supplement; the work then sees the bare original.
       */
      const body = buildWorkInboundBody({
        roleText:
          workflowHint +
          (text || (workflowTask && !quoted.length ? 'Execute workflow "' + workflowTask.title + '".' : '')),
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
        // Merge all attachments of quoted messages: the work must read user images/files directly, without asking role again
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
        // Running: the task message must not persist first; queue it with injections; append after the current
        // parts flush at the turn boundary. Otherwise the already-sent assistant message is pushed back by the new task, and the prefix forks mid-way on next history rebuild.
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
      if (!w) return { ok: false, error: 'No work with id "' + id + '"' }
      const handle = running.get(w.id)
      if (!handle) return { ok: false, error: '"' + w.name + '" is not running right now' }
      handle.pauseRequested = true
      handle.stopRequested = true
      handle.ctrl.abort()
      return { ok: true, id: w.id, name: w.name, status: 'paused' }
    },

    start: (id: string, text?: string): WorkCallResult => {
      const w = find(id)
      if (!w) return { ok: false, error: 'No work with id "' + id + '"' }
      if (running.has(w.id)) return { ok: false, error: '"' + w.name + '" is already running; no need to start again' }
      const body =
        text?.trim() ||
        'Continue the unfinished part from the previous round. First call api.task.list() to check unsubmitted todos, keep going toward the original goal, and report the delivery as usual when done.'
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
      if (!w) return { ok: false, error: 'No work with id "' + id + '"' }
      const text = statement.trim()
      if (!text) return { ok: false, error: 'Stop statement cannot be empty; without a statement use a forced stop' }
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
          lastIssue: 'Stopped by user: ' + text,
        }))
      }
      const latest = deps.getWorks().find((x) => x.id === w.id) ?? w
      deps.deliverToRole(
        latest,
        [
          '[User stopped work]',
          'Work "' + w.name + '"' + (handle ? '\'s current loop has been closed.' : ' has been stopped (no loop was running).'),
          'Stop statement: ' + text,
          'Existing context is preserved; decide next steps from this statement and give the user a brief closing note if needed.',
        ].join('\n'),
        {},
      )
      return { ok: true, id: w.id, name: w.name, status: 'stopped' }
    },
  }
}

/** Read context usage from work history: prefer live runUsage, then the latest assistant message with usage */
export function workContextTokens(w: WorkSession): number {
  const live = w.runUsage?.contextTokens
  if (typeof live === 'number' && live > 0) return live
  for (let i = w.messages.length - 1; i >= 0; i--) {
    const used = w.messages[i]?.usage?.contextTokens
    if (typeof used === 'number' && used > 0) return used
  }
  // With no server usage at all (local fake stream / some proxies), estimate roughly by characters; err high, to avoid reusing a full context by mistake.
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


