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
import type { AgentPart, ConversationMessage, MessageUsage, WorkOriginContext, WorkSession, WorkStatus, WorkTask } from '../types'
import { createExecuteTools } from '../sandbox/execute'
import { workCacheSession } from '../../ai/cacheSession'
import type { AskFormPayload } from '../tools'
import { buildWorkInboundBody, normalizeRefMessageIds } from '../roleWork/inboundBody'
import { workRecycleDigest } from './recycleDigest'
import type { WorkCallResult, WorkCreateInput, WorkSendInput, WorkStatusResult, WorkSummary } from '../roleWork/types'
import { defaultWorkName } from '../roleWork/types'
import { apiBriefForGroups } from './groups'
import { workRuntimeApiAllow } from '../agentProfile'
import { runWorkTask, type WorkRunOutcome } from './runner'
import { pauseProbe } from './pauseProbe'
import { createTaskOps, decideTaskWake, taskIsOpen, taskWakeReminder } from './task'
import type { WorkManager, WorkManagerDeps, WorkNodeWrite, WorkTurnConfig } from './types'
import { executeTitleOf, WORK_CONTEXT_LIMIT, workContextTokens } from './context'
import { abnormalReportText, stopWithStatementReportText } from './reports'
import { createWorkHostApi } from './hostApi'
import { collectNodeWrite, nodeDeliveryPath } from './nodeMutation'
import type { SandboxWaitOutcome } from '../sandbox/types/options'
import { addUsageTotals, combinedUsageTotals, workContextPressure, workRunResult } from './runState'

export type { WorkDeliveryMeta, WorkManager, WorkManagerDeps, WorkTurnConfig } from './types'
export { WORK_CONTEXT_LIMIT, workContextTokens } from './context'

const NAME_PATTERN = /^[^\s/\\:*?"<>|]{1,32}$/
/** Max times an unsubmitted task force-wakes its work */
const MAX_TASK_FORCE_WAKES = 5
/**
 * Minimum interval between two forced wake-ups of the same task. Wakes used to fire at every run close,
 * so a task whose model kept closing early burned all 5 wakes inside ~3 minutes (measured in a real
 * process-feedback run) and got reported abnormal long before the 10-minute wait it was told to honor.
 */
const TASK_WAKE_GAP_MS = 120_000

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
  /** Node mutations made during this run; host.send warns when a delivery omits them */
  nodeWrites: Map<string, WorkNodeWrite>
  startedAt: number
}

export function createWorkManager(deps: WorkManagerDeps): WorkManager {
  const running = new Map<string, RunHandle>()
  /**
   * Authoritative task snapshot per work: task.update / task.add / task.list inside one execute
   * read and write this map first (null = no task yet), avoiding stale props/store snapshots where
   * an update receipt says 1/6 but the next list still reads 0/6.
   */
  const liveTasks = new Map<string, WorkTask | null>()
  /**
   * Inbound counter per work: bumped whenever a role task / supplement is handed to it. `api.wait`
   * polls this to end early instead of sleeping over a message that already arrived (same lesson
   * as the role-side wait: a fixed 90 s sleep once swallowed a delivered instruction).
   */
  const inboundTicks = new Map<string, number>()
  /** Last inbound body queued during a run: the wait receipt can preview it before it is persisted */
  const inboundPreview = new Map<string, { id: string; text: string }>()
  let turn: WorkTurnConfig | null = null

  const bumpInbound = (workId: string, preview?: { id: string; text: string }): void => {
    inboundTicks.set(workId, (inboundTicks.get(workId) ?? 0) + 1)
    if (preview) inboundPreview.set(workId, preview)
  }

  const cacheTask = (workId: string, task: WorkTask | undefined): void => {
    liveTasks.set(workId, task ?? null)
  }

  const save = (next: WorkSession): void => {
    cacheTask(next.id, next.task)
    deps.setWorks((prev) => (prev.some((w) => w.id === next.id) ? prev.map((w) => (w.id === next.id ? next : w)) : [...prev, next]))
  }

  /** id is the primary key; display name only falls back in send when exactly one work shares it */
  const find = (raw: string): WorkSession | null => {
    const id = raw.trim()
    return deps.getWorks().find((w) => w.id === id) ?? null
  }

  const patch = (id: string, fn: (w: WorkSession) => WorkSession): void => {
    deps.setWorks((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w
        const next = fn(w)
        if (next.task !== w.task) cacheTask(id, next.task)
        return next
      }),
    )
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

  const hostApi = (workId: string) =>
    createWorkHostApi(workId, {
      getWork: (id) => deps.getWorks().find((w) => w.id === id),
      markDelivered: (id) => {
        const handle = running.get(id)
        if (handle) handle.delivered = true
      },
      patch,
      deliverToRole: deps.deliverToRole,
      nodeWrites: () => [...(running.get(workId)?.nodeWrites.values() ?? [])],
      nodePath: (id) => nodeDeliveryPath(turn?.sandbox.nodes, id),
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
     * exam is rebuilt by **this work's node**, not reused from the role-turn snapshot:
     * the role turn may not be looking at a node, while the work task body explicitly states node=….
     * The data relay is goal-level and shared; only the actor label changes to this work's id.
     */
    ...(work.nodeId && cfg.examFor ? { exam: cfg.examFor(work.nodeId) } : {}),
    ...(cfg.relayFor ? { relay: cfg.relayFor(work.id) } : {}),
    // A work cannot spawn works, send channel messages, or approve external paths; these groups are blocked
    // by apiAllow even if present in the base; the injected fields are cleared here too, so buildApi does not assemble empty shells.
    work: undefined,
    chat: undefined,
    permission: undefined,
    delivery: undefined,
    memory: cfg.memory?.(work.id),
    host: hostApi(work.id),
    onApiResult: (name: string, _args: unknown[], result: unknown) => {
      const handle = running.get(work.id)
      if (handle) collectNodeWrite(handle.nodeWrites, name, result)
    },
    task: createTaskOps(
      () => {
        if (liveTasks.has(work.id)) return liveTasks.get(work.id) ?? undefined
        return deps.getWorks().find((w) => w.id === work.id)?.task
      },
      (task) => {
        cacheTask(work.id, task)
        patch(work.id, (w) => ({ ...w, task, lastActiveAt: Date.now() }))
      },
      () => crypto.randomUUID(),
    ),
    ...(cfg.ask ? { ask: (form: AskFormPayload) => cfg.ask!(work.id, form, running.get(work.id)?.ctrl.signal ?? new AbortController().signal) } : {}),
    // Like ask, wait uses the work's own run signal: the role turn ended long ago; the role ctrl cannot be its lifeline.
    wait: (ms: number) =>
      new Promise<SandboxWaitOutcome>((resolve, reject) => {
        const signal = running.get(work.id)?.ctrl.signal
        if (signal?.aborted) {
          reject(new Error('Wait aborted by user'))
          return
        }
        const startedAt = Date.now()
        const baseline = inboundTicks.get(work.id) ?? 0
        const finish = (interrupted: boolean) => {
          cleanup()
          if (!interrupted) {
            resolve({ waitedMs: Date.now() - startedAt })
            return
          }
          const latest = deps.getWorks().find((w) => w.id === work.id)?.messages.at(-1)
          const pending = inboundPreview.get(work.id)
          inboundPreview.delete(work.id)
          const text = (pending?.text ?? latest?.parts
            .filter((p): p is Extract<AgentPart, { type: 'text' }> => p.type === 'text')
            .map((p) => p.text)
            .join(' ')) ?? ''
          resolve({
            waitedMs: Date.now() - startedAt,
            interrupted: true,
            ...(latest || pending
              ? {
                  message: {
                    id: pending?.id ?? latest?.id ?? '',
                    from: 'role',
                    text: text.replace(/\s+/g, ' ').trim().slice(0, 300),
                  },
                }
              : {}),
          })
        }
        const timer = setTimeout(() => finish(false), ms)
        const poll = setInterval(() => {
          if ((inboundTicks.get(work.id) ?? 0) !== baseline) finish(true)
        }, 400)
        const onAbort = () => {
          cleanup()
          reject(new Error('Wait aborted by user'))
        }
        const cleanup = () => {
          clearTimeout(timer)
          clearInterval(poll)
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
    const text = abnormalReportText(work.name, issue, kind)
    const latest = deps.getWorks().find((w) => w.id === work.id) ?? work
    deps.deliverToRole(latest, text, {
      auto: true,
      ...(latest.delivery ? { delivery: latest.delivery } : {}),
    })
  }

  /**
   * Pending throttled force-wake per work: the wake is scheduled for `task.lastWakeAt + gap` instead of
   * firing at every run close, and any real run start cancels it so the reminder never doubles up.
   */
  const wakeTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const clearWakeTimer = (workId: string): void => {
    const timer = wakeTimers.get(workId)
    if (timer === undefined) return
    clearTimeout(timer)
    wakeTimers.delete(workId)
  }

  /**
   * Take one force wake for the work's still-open task: bump the counter, append the reminder as a new
   * user message and run one more turn. Re-checks the ledger so a wake scheduled while idle never starts
   * a second run on a work that already resumed, submitted, or disappeared.
   */
  const forceTaskWake = (workId: string): void => {
    const latest = deps.getWorks().find((w) => w.id === workId)
    if (!latest || running.has(latest.id)) return
    // A pause / stop after the wake was scheduled belongs to the person; do not restart the loop behind it.
    if (latest.status === 'paused' || latest.status === 'stopped') return
    const task = latest.task
    if (!task || task.status !== 'open') return
    if (task.forceWakes >= MAX_TASK_FORCE_WAKES) return
    const attempt = task.forceWakes + 1
    const at = Date.now()
    patch(workId, (w) =>
      w.task && w.task.status === 'open'
        ? { ...w, task: { ...w.task, forceWakes: attempt, lastWakeAt: at }, lastActiveAt: at }
        : w,
    )
    appendMessage(workId, {
      id: crypto.randomUUID(),
      role: 'user',
      parts: [{ type: 'text', text: taskWakeReminder(task, attempt, MAX_TASK_FORCE_WAKES) }],
      ts: at,
    })
    const started = deps.getWorks().find((w) => w.id === workId)
    if (started) startLoop(started)
  }

  const startLoop = (work: WorkSession): void => {
    clearWakeTimer(work.id)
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
      nodeWrites: new Map(),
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
      const attachments = await (deps.loadAttachments?.(work.messages) ?? Promise.resolve({ images: new Map(), files: new Map() }))
      outcome = await runWorkTask({
        system: deps.buildSystem(work.roleId, cfg.apiAdditions, work),
        workId: work.id,
        session: deps.cacheSession ?? workCacheSession(deps.roleId),
        messages: work.messages,
        images: attachments.images,
        files: attachments.files,
        tools: createExecuteTools(workSandbox(cfg, work)),
        provider: cfg.provider,
        model: cfg.model,
        ...(cfg.effort ? { effort: cfg.effort } : {}),
        contextWindow: cfg.contextWindow,
        signal: handle.ctrl.signal,
        ...(deps.pauseRequested
          ? { pauseRequested: pauseProbe(deps.pauseRequested, () => { handle.pauseRequested = true }) }
          : {}),
        onEvent: (e) => {
          if (e.type === 'tool-call' && e.name === 'execute') {
            const title = executeTitleOf(e.args)
            const at = Date.now()
            patch(work.id, (w) => ({
              ...w,
              execCount: (w.execCount ?? w.execTrace.length) + 1,
              execTrace: [...w.execTrace, { at, title, callId: e.id }].slice(-50),
            }))
          } else if (e.type === 'tool-result' && e.name === 'execute') {
            const endedAt = Date.now()
            patch(work.id, (w) => {
              let matched = false
              const execTrace = w.execTrace.map((t) => {
                if (matched || t.callId !== e.id) return t
                matched = true
                return { ...t, endedAt, durationMs: Math.max(0, endedAt - t.at), ok: e.ok }
              })
              return {
                ...w,
                execTrace,
                ...(e.ok === false ? { execFailedCount: (w.execFailedCount ?? 0) + 1 } : {}),
              }
            })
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
    /*
     * Parked on purpose (browser handoff): the run ended because the page went to the person, not
     * because the model finished or failed. Reported as `paused`, so the session offers "start again"
     * instead of looking like a half-finished delivery.
     */
    const parked = handle.pauseRequested || Boolean(deps.pauseRequested?.())
    const issue =
      outcome.error ??
      (parked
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
    const status: WorkStatus = parked
      ? 'paused'
      : handle.stopRequested
        ? 'stopped'
        : outcome.status === 'complete' || outcome.status === 'incomplete'
          ? 'idle'
          : outcome.status
    const runOutcome = workRunResult(outcome, {
      parked,
      stopped: handle.stopRequested,
    })
    const nextRuns = work.runs + (outcome.status === 'complete' || outcome.status === 'incomplete' ? 1 : 0)
    const nextRuntimeMs = work.runtimeMs + Math.max(0, Date.now() - handle.startedAt)
    patch(work.id, (w) => {
      const runUsage = w.runUsage ?? outcome.usage ?? undefined
      return {
        ...w,
        status,
        runs: nextRuns,
        runningSince: undefined,
        runtimeMs: nextRuntimeMs,
        runUsage: undefined,
        lastRunOutcome: runOutcome,
        ...(runUsage ? { usageTotals: addUsageTotals(w.usageTotals, runUsage) } : {}),
        ...(outcome.delivery && !handle.delivered ? { lastDelivery: outcome.delivery } : {}),
        ...(issue ? { lastIssue: issue } : {}),
      }
    })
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
    const taskAfterRun = liveTasks.has(work.id) ? liveTasks.get(work.id) ?? undefined : latestAfterRun.task
    const openTask = taskAfterRun?.status === 'open' ? taskAfterRun : null
    const wakeDecision = decideTaskWake({
      ...(taskAfterRun ? { task: taskAfterRun } : {}),
      ...(latestAfterRun.awaitingRoleReply ? { awaitingRoleReply: true } : {}),
      ...(handle.stopRequested ? { stopRequested: true } : {}),
      ...(handle.hostAborted ? { hostAborted: true } : {}),
      status: outcome.status,
      maxWake: MAX_TASK_FORCE_WAKES,
    })
    // discuss / handoff waits for the role's next message; forced waking here burns turns with no new input.
    if (wakeDecision === 'wait-role') return
    if (openTask && wakeDecision !== 'none') {
      if (openTask.forceWakes < MAX_TASK_FORCE_WAKES) {
        /*
         * Throttle: a wake right after the previous one just burns a turn with no new material. Record the
         * decision now but start the turn only when the gap has elapsed; a real start (role message, user
         * start) cancels this timer, and forceTaskWake re-checks the ledger before running.
         */
        const gap = deps.taskWakeGapMs ?? TASK_WAKE_GAP_MS
        const wait = (openTask.lastWakeAt ?? 0) + gap - Date.now()
        if (wait > 0) {
          clearWakeTimer(work.id)
          wakeTimers.set(
            work.id,
            setTimeout(() => {
              wakeTimers.delete(work.id)
              forceTaskWake(work.id)
            }, wait),
          )
          return
        }
        forceTaskWake(work.id)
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
  const createWork = (input?: WorkCreateInput, opts?: { allowNameOfExistingId?: string }): WorkCallResult => {
    const raw = input?.name?.trim()
    if (raw && !NAME_PATTERN.test(raw)) {
      return { ok: false, error: 'Invalid work name: 1-32 chars, must not contain / \\ : * ? " < > |' }
    }
    const name = raw || defaultWorkName(deps.getWorks())
    if (deps.getWorks().some((w) => w.name === name && w.id !== opts?.allowNameOfExistingId)) {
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
    return { ok: true, id: work.id, workId: work.id, name: work.name, addressable: true, createdAt: now, at: Date.now() }
  }

  const api = {
    list: (): WorkSummary[] =>
      deps.getWorks().map((w) => {
        const contextTokens = workContextTokens(w)
        const usageTotals = combinedUsageTotals(w)
        const execCount = w.execCount ?? w.execTrace.length
        return {
          id: w.id,
          name: w.name,
          ...(w.nodeId ? { nodeId: w.nodeId } : {}),
          status: w.status,
          runs: w.runs,
          runtimeMs: w.runtimeMs + (w.runningSince ? Math.max(0, Date.now() - w.runningSince) : 0),
          createdAt: w.createdAt,
          lastActiveAt: w.lastActiveAt,
          contextTokens,
          contextLimit: WORK_CONTEXT_LIMIT,
          reusable: contextTokens < WORK_CONTEXT_LIMIT,
          contextPressure: workContextPressure(contextTokens),
          ...(w.lastRunOutcome ? { lastRunOutcome: w.lastRunOutcome } : {}),
          ...(usageTotals ? { usageTotals } : {}),
          ...(execCount ? { execCount } : {}),
          ...(w.execFailedCount ? { execFailedCount: w.execFailedCount } : {}),
        }
      }),

    status: (id: string): WorkStatusResult | { error: string } => {
      const w = find(id)
      if (!w) {
        return {
          error:
            'No work with id "' +
            id +
            '" in the current work ledger; call work.list() to see live ids. If you just called work.create and got ok:true, reuse the returned id/workId verbatim — the id is permanent; do not create a replacement.',
        }
      }
      const contextTokens = workContextTokens(w)
      const handle = running.get(w.id)
      const usageTotals = combinedUsageTotals(w)
      return {
        id: w.id,
        name: w.name,
        ...(w.nodeId ? { nodeId: w.nodeId } : {}),
        status: handle ? 'running' : w.status,
        running: !!handle,
        queued: handle?.injections.length ?? 0,
        runs: w.runs,
        runtimeMs: w.runtimeMs + (w.runningSince ? Math.max(0, Date.now() - w.runningSince) : 0),
        createdAt: w.createdAt,
        lastActiveAt: w.lastActiveAt,
        contextTokens,
        contextLimit: WORK_CONTEXT_LIMIT,
        reusable: contextTokens < WORK_CONTEXT_LIMIT,
        contextPressure: workContextPressure(contextTokens),
        ...(w.lastRunOutcome ? { lastRunOutcome: w.lastRunOutcome } : {}),
        ...(usageTotals ? { usageTotals } : {}),
        execCount: w.execCount ?? w.execTrace.length,
        ...(w.execFailedCount ? { execFailedCount: w.execFailedCount } : {}),
        recentExecutes: w.execTrace.slice(-50),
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
      liveTasks.delete(w.id)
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
          error:
            'No work with id "' +
            input.id +
            '" in the current work ledger; call work.list() to see live ids. If you just called work.create and got ok:true, reuse the returned id/workId verbatim and retry this same send — the id is permanent; do not create a replacement or pass a display name.',
        }
      }
      const text = (input.text ?? '').trim()
      /*
       * Work node binding: explicit nodeId first, then capture `node=<uuid>` from the task body
       * (content-generation instructions write it this way), finally keep the work's bound node. The work's
       * exam is assembled by it; no binding means truly no exam capability, not an empty shell that fails on call.
       */
      const nodeFromText = text.match(
        /node\s*=\s*["']?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/,
      )?.[1]
      const boundNodeId = input.nodeId?.trim() || nodeFromText || w.nodeId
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
      let autoRefMessageId: string | undefined
      if (!refIds.length) {
        /*
         * The role often forgets refMessageIds when dispatching a fresh work; without them the
         * work never sees the user's original words and must burn a discuss round asking for them.
         * Attach the latest user/group inbound message automatically (host-provided; never when the
         * latest inbound was work/agent/hidden, so stale user text is not forwarded).
         */
        const candidate = deps.latestUserMessage?.() ?? null
        const hasContent =
          !!candidate &&
          (candidate.images?.length ||
            candidate.files?.length ||
            candidate.parts.some((part) => part.type === 'text' && part.text.trim().length > 0))
        if (candidate && hasContent) {
          quoted.push(candidate)
          autoRefMessageId = candidate.id
        }
      }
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
       * node=… lives in the quoted message. Scan once more, else the work has a task but no node, and exam goes empty again.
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
      if (!text && !quoted.length) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY',
          error: 'work.send requires text or refMessageIds/messageId (forwarding only the original still needs refMessageIds).',
        }
      }

      /*
       * Context full at 100k: the work layer does not compact, only retire. Before deleting, confirm it
       * is not running and has no unsubmitted task — both would be lost with the deletion. When safe, delete
       * old and create new; this dispatch lands on the new work (name kept, receipt id is new); when unsafe, reject so role closes/submits or stops explicitly first.
       */
      let recycledFrom: string | undefined
      let recycledDigest = ''
      let taskDiscarded: string | undefined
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
        if (taskIsOpen(w.task) && !input.forceRecycle) {
          return {
            ok: false,
            code: 'WORK_HAS_UNSUBMITTED_TASK',
            error:
              'Work "' + w.name + '" context reached 100k and still has an unsubmitted task "' + w.task!.title + '"; it cannot accept another message. If that task can no longer be completed, resend with forceRecycle:true to retire this work and its task; otherwise start a fresh work.',
          }
        }
        taskDiscarded = taskIsOpen(w.task) ? w.task!.title : undefined
        const old = w
        /*
         * Create the replacement first and verify it is visible, then retire the old work: if
         * creation fails, the old work remains intact instead of the role getting a dangling
         * receipt id after both deletion and failed creation.
         */
        const created = createWork(
          {
            name: old.name,
            ...(old.nodeId ? { nodeId: old.nodeId } : {}),
          },
          { allowNameOfExistingId: old.id },
        )
        if (!created.ok) return created
        if (!find(created.id!)) {
          deps.setWorks((prev) => prev.filter((cur) => cur.id !== created.id))
          return { ok: false, code: 'WORK_CREATE_FAILED', error: 'Replacement work was not persisted; the old work was kept. Retry or create a new work explicitly.' }
        }
        deps.setWorks((prev) => prev.filter((cur) => cur.id !== old.id))
        liveTasks.delete(old.id)
        const fresh = find(created.id!)
        if (!fresh) {
          return { ok: false, code: 'WORK_DISPATCH_FAILED', error: 'Recycled work "' + created.id + '" disappeared from the ledger after retiring "' + old.id + '"; retry work.create explicitly.' }
        }
        recycledFrom = old.id
        recycledDigest = workRecycleDigest(old)
        w = fresh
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
      /*
       * Two-block body (see roleWork/inboundBody): user original first (rendered as-is by host, role cannot
       * alter it), role supplement after. Dispatch works even if role forgot the supplement; the work then sees the bare original.
       */
      const sentAt = Date.now()
      const priorHistory = [input.history?.trim(), recycledDigest].filter(Boolean).join('\n\n')
      const body = buildWorkInboundBody({
        roleText: text,
        roleName,
        workName: w.name,
        referenced: quoted,
        history: priorHistory,
        sentAt,
      })
      const task: ConversationMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        parts: [{ type: 'text', text: body }],
        ts: sentAt,
        channel: {
          channel: 'work',
          from: { kind: 'role', id: deps.roleId, name: roleName },
          to: { kind: 'work', id: w.id, name: w.name },
          ts: sentAt,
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
      const recycled = {
        ...(recycledFrom ? { recycledFrom } : {}),
        ...(taskDiscarded ? { taskDiscarded } : {}),
      }
      const autoRef = autoRefMessageId ? { autoRefMessageId } : {}
      if (handle) {
        // Running: the task message must not persist first; queue it with injections; append after the current
        // parts flush at the turn boundary. Otherwise the already-sent assistant message is pushed back by the new task, and the prefix forks mid-way on next history rebuild.
        handle.injections.push({ text: body, message: task })
        bumpInbound(w.id, { id: task.id, text: body })
        patch(w.id, (cur) => ({ ...cur, lastActiveAt: Date.now(), awaitingRoleReply: false }))
        return { ok: true, id: w.id, workId: w.id, name: w.name, mode: 'queued', at: sentAt, ...autoRef, ...recycled }
      }
      appendMessage(w.id, task)
      bumpInbound(w.id, { id: task.id, text: body })
      patch(w.id, (cur) => ({ ...cur, awaitingRoleReply: false }))
      const latest = deps.getWorks().find((cur) => cur.id === w.id)
      if (!latest) {
        return {
          ok: false,
          code: 'WORK_DISPATCH_FAILED',
          error: 'Work "' + w.id + '" disappeared from the session ledger before the turn could start; check the role session store and retry.',
        }
      }
      startLoop(latest)
      return { ok: true, id: w.id, workId: w.id, name: w.name, mode: 'started', at: sentAt, ...autoRef, ...recycled }
    },
  }

  return {
    api,
    setTurn: (config) => {
      turn = config
    },
    abortAll: () => {
      for (const id of [...wakeTimers.keys()]) clearWakeTimer(id)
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
      patch(w.id, (cur) => ({ ...cur, awaitingRoleReply: false }))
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
        stopWithStatementReportText(w.name, text, Boolean(handle)),
        {},
      )
      return { ok: true, id: w.id, name: w.name, status: 'stopped' }
    },
  }
}


