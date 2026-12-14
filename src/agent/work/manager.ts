/**
 * work 的宿主管理器：一段 role 对话一个实例（useAgent 按 conversationId 持有，跨轮存活）。
 *
 * - role 侧通过 WorkSandboxApi 调 list/status/stop/create/kill/send；
 * - work 侧只有 HostSandboxApi：host.send 把交付写回 role 的 Work 通道；
 * - 多个 work 可并发；一个 work 同一时刻只跑一轮，运行中 send 进跳边界注入；
 * - work 没有人格、没有 role 的上下文；系统提示词每轮由 buildSystem 现拼，不读创建时快照。
 *
 * 会话账本住在 Conversation.works 上（随 chat.json 落盘、随 role 对话删除消失）；
 * 管理器自己只留内存态：在跑句柄、注入队列。进程被杀后 running 复位为 interrupted
 * （registry 载入归一化），注入队列随进程消失。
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
/** 一个未提交 task 最多把 work 强制唤醒几次 */
const MAX_TASK_FORCE_WAKES = 5
/**
 * work 可继续复用的上下文上限（token）。到线就不再续派，由 `send` 在安全时删旧建新；
 * work 层没有压缩：满上下文只能弃用，不能把摘要塞回同一个 work。
 */
export const WORK_CONTEXT_LIMIT = 100_000

/**
 * work 回传给 role 的一条消息账：正文之外的全部协议字段。
 * 集中成一个类型，是因为 manager 与 learn/ops/host 两处实现必须同构（否则管理员面
 * 与运行时面行为分叉），共享一份形状比各自手写对象字面量可靠。
 */
export interface WorkDeliveryMeta {
  quoteMessageId?: string
  auto?: boolean
  extra?: ChannelExtra
  delivery?: DeliveryRecord
  /** 回包性质：delivery（缺省）/ discuss / handoff */
  kind?: 'delivery' | 'discuss' | 'handoff'
  /** 给 role 的内部笔记（为什么这么做、哪里绕了） */
  internalNotes?: string
  /** 派单时绑定的来源通道：由 work 自己带着走，role 据此路由 */
  originContext?: WorkOriginContext
}

export interface WorkTurnConfig {
  sandbox: Parameters<typeof createExecuteTools>[0]
  provider: ResolvedProvider
  model: string
  effort?: ReasoningEffort
  contextWindow: number
  /**
   * work 的 api.ask：工作层不经过 role 的头脑，但问询要借 role 的身份落进它当前通道。
   * 由宿主注入；没有就退回沙箱基座里 role 自己的 ask（通常更短命，不推荐）。
   */
  ask?: (workId: string, form: AskFormPayload, signal: AbortSignal) => Promise<unknown>
  /** 这一轮 work 自己的记忆（按 work id 隔离）；由宿主注入 */
  memory?: (workId: string) => MemoryOps
  /**
   * 按 work 绑定的节点现造 exam 组。role 轮首的 exam 只属于 role 当前节点，
   * 不能拿来给 work 用；work 节点不同或轮首没有节点时，必须在这里按 work.nodeId 重造。
   */
  examFor?: (nodeId: string) => Parameters<typeof createExecuteTools>[0]['exam']
  /** 按 work 绑定的节点现造 tmp 作用域；不注入时沿用 role 轮首那份 */
  tmpFor?: (nodeId: string) => Parameters<typeof createExecuteTools>[0]['tmp']
  /** 实体在 work 固有面之外追加的 API 组（见 AgentProfile.apiAdditions） */
  apiAdditions?: readonly string[]
}

export interface WorkManagerDeps {
  roleId: AgentProfileId
  /** 外部智能体的 work 只保留固有 API 面；额外能力走 apiAdditions */
  external?: boolean
  /** role 的显示名：写进 Work 通道的元信息，避免模型/界面只看到 role id */
  roleName?: string
  roleConversationId: string
  goalId?: string
  getWorks: () => WorkSession[]
  setWorks: (update: (prev: WorkSession[]) => WorkSession[]) => void
  /** 每轮取当前提示词文件顺序现拼的系统提示词（无任何人设）；第二参为实体追加 API 组 */
  buildSystem: (roleId: AgentProfileId, apiAdditions?: readonly string[]) => string
  /** role 会话里按 messageId 找一条用户消息（转发用） */
  roleMessage: (messageId: string) => ConversationMessage | null
  /** 把一条 outbound work 通道消息记到 role 的通道流水 */
  appendOutbound: (work: WorkSession, text: string, meta: WorkDeliveryMeta) => void
  /** host.send / 自动兜底：把交付写回 role（宿主负责写通道 + 注入/起轮） */
  deliverToRole: (work: WorkSession, text: string, meta: WorkDeliveryMeta) => void
  /**
   * 本轮 loop 的来源通道（Runtime 绑定）：派单时快照到 WorkSession.origin，
   * work 回包时原样带回。宿主不注入时退回 work 自己的 link 快照。
   */
  originOf?: () => WorkOriginContext | null
  /** 按该 role 的注册表解析工作流；不注入时带 workflow 的 send 失败 */
  resolveWorkflow?: (id: string) => WorkflowDefinition | null
  /** 当前会话的通道强关联（本 work 创建时拷一份快照，决定面板出现在哪条通道） */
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
  /** UI 专用：暂停当前轮，保留 work 与 task；状态记为 paused，可用 start 继续。 */
  pause(id: string): WorkCallResult
  /** UI 专用：对暂停 / 停止 / 空闲的 work 下发一条继续指令并重新开跑。 */
  start(id: string, text?: string): WorkCallResult
  /**
   * UI 专用：带终止声明的停止。先关闭当前 loop，再把声明作为 Work 通道消息
   * 发给 role 并激活它；没有声明时调用方应走 api.stop（强制终止，不通知 role）。
   */
  stopWithStatement(id: string, statement: string): WorkCallResult
}

interface PendingInjection {
  text: string
  /** 被注入的任务消息：等当前一段 parts 落库之后再 append，保持 user/assistant 的真实顺序 */
  message: ConversationMessage
}

interface RunHandle {
  runId: string
  ctrl: AbortController
  /** role 在跑动中补的指令，连同任务消息一起排队 */
  injections: PendingInjection[]
  stopRequested: boolean
  /** 用户写下的终止声明；有它时收口说明写成「用户终止」，不是 role 强制停止 */
  stopStatement?: string
  /** UI 暂停：停止本轮但保留 work 与 task，收口状态记 paused */
  pauseRequested: boolean
  /** 宿主级联停止（role 停止 / 卸载）导致的中断，不要再反过来给 role 上报 */
  hostAborted: boolean
  /** 本轮是否已经显式 host.send */
  delivered: boolean
  startedAt: number
}

export function createWorkManager(deps: WorkManagerDeps): WorkManager {
  const running = new Map<string, RunHandle>()
  let turn: WorkTurnConfig | null = null

  const save = (next: WorkSession): void => {
    deps.setWorks((prev) => (prev.some((w) => w.id === next.id) ? prev.map((w) => (w.id === next.id ? next : w)) : [...prev, next]))
  }

  /** id 是主口径；显示名只允许在 send 时做**唯一同名**兜底 */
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
       * 回包性质决定它算不算「交付」：discuss（商量 / 反驳 / 请示）与 handoff（干不了、
       * 申请转交）都要回到 role 的上下文里，但**不能**把 handle.delivered 标成 true，
       * 否则 role 会以为任务已经收口，用户再也等不到最终答复。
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
       * 交付并入回传（入参强校验在调用口，不在提示词）：
       * 校验失败当场回结构化错误码，模型 rexecute 一次就能改对；通过后与本 work 的
       * 累计账合并，正文末尾追加清单，role 才知道可以用 chat.send({ deliveryFrom }) 转发。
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
      // 单条消息只挂本次 diff；work.delivery 仍保留累计账，避免 role 转发时旧项重生。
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
        // 商量 / 转交只是这条线的一份进展，不覆盖上一份交付正文，也不改 delivered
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
     * 提示词里的 apiBrief 与实际门面必须同一份：没绑定节点时 exam 组不会装配，
     * 能力面也要同步摘掉，否则又变成「提示词说有、api.exam 调不到」。
     */
    const allow = workRuntimeApiAllow(deps.roleId, cfg.apiAdditions, { sharedOnly: deps.external })
    const effectiveAllow = work.nodeId ? allow : allow.filter((group) => group !== 'exam')
    return {
    ...cfg.sandbox,
    /*
     * exam / tmp 按**这个 work 的节点**重造，不能沿用 role 轮首的快照：
     * role 那一轮可能没在看节点，而 work 的任务正文里明确写了 node=…。
     * 没绑定节点时，tmp 退到 `work:<id>` 这个稳定作用域，至少不会随 role 换节点而丢。
     */
    ...(work.nodeId && cfg.examFor ? { exam: cfg.examFor(work.nodeId) } : {}),
    ...(cfg.tmpFor ? { tmp: cfg.tmpFor(work.nodeId ?? 'work:' + work.id) } : {}),
    // work 不能再派 work、不能发通道、不能审批外部路径；这些组即使基座里有也被 apiAllow 挡死，
    // 这里再把注入字段清掉，避免 buildApi 装配出空壳。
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
    // wait 与 ask 一样用 work 自己的 run 信号：role 轮早已结束，不能拿 role 的 ctrl 当命。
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
    // role 的 node 只读白名单不能漏进 work：work 要按自己的领域面继续可写
    // userInfo 只给 work 读：画像的写入仍归 role / 用户，不由执行层改。
    apiMethods: { userInfo: ['get'] },
    }
  }

  /**
   * work 异常终止时的系统上报：不是用户/role 主动叫停，role 必须知道这轮没有正常交付。
   * 它走普通 Work 通道消息，role 空闲就起一轮、在跑就在跳边界注入。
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
      // role 转发来的图片 / 文件正文必须随 work 历史一起还原，否则 work 只看到文件名。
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
        // 每完成一次请求就更新 live 账，右栏不用等整个 loop 收口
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
           * 任务消息不能在 send 时先落库：当前这一轮可能还有 parts 没 flush，
           * 先落会变成「user 任务在 assistant 回复之前」，下一次还原历史时前缀就分叉了。
           * 这里等 flush 完再 append，保证落库顺序与实发顺序一致。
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
     * 收口时还排着的注入没有机会再进跳边界：按「先 assistant 收口、再 user 任务」的顺序
     * 补落库，至少不把任务和已经实发的回复倒过来；下一轮 send 可以接着处理它们。
     */
    for (const pending of handle.injections.splice(0)) appendMessage(work.id, pending.message)
    deps.onRunEnd?.(work.id, handle.runId)

    /*
     * 未提交 task 的强制唤醒：模型正常收口 / 输出不完整时，只要 task 还 open，
     * 就把提醒作为一条新的 user 消息落进历史并再跑一轮。一个 task 最多 5 次；
     * 第 6 次收口仍没提交时按异常上报，不再无限循环。主动停止 / 级联中断不唤醒。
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

    // host.send 是主路径；漏了就把最后一段正文自动回传（标记 auto），role 仍能收口。
    if (!handle.delivered && !handle.stopRequested && outcome.delivery && outcome.status !== 'interrupted' && outcome.status !== 'error') {
      const latest = deps.getWorks().find((w) => w.id === work.id) ?? work
      deps.deliverToRole(latest, outcome.delivery, {
        auto: true,
        ...(latest.delivery ? { delivery: latest.delivery } : {}),
      })
    }

    /*
     * 异常终止与「用户/role 主动停止」分开：主动停止已经由 stopWithStatement / api.stop
     * 负责（后者明确不通知 role），只有出错、非主动中断、输出不完整或无法启动才由系统
     * 自动上报，避免停止操作反过来又激活 role。hostAborted 是 role 停止 / 页面卸载时
     * 的级联中断，也排除。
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

  /** 建 work 的唯一入口：api.create 与「上下文满后安全回收」共用同一套校验 */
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
     * 回执必须与账本一致：setWorks 在「会话不在当前 store」时是静默 no-op，
     * 以前这里照样回 ok:true，role 拿着 id 立刻 list/send 就 WORK_NOT_FOUND。
     * 现在落库后当场回读；看不见就报失败，让 role 知道要修的是通道而不是 id。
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
      // 删除会丢掉在跑轮的产物与未提交 task：先拒绝，等收口或显式停止后再删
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
        // id 是主口径；显示名只在恰好一个 work 同名时兜底，重名拒绝，避免静默发错人。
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
       * work 的节点绑定：显式 nodeId 优先，其次从任务正文的 `node=<uuid>` 捕获
       * （内容生成指令就这么写），最后沿用 work 已绑定的节点。work 的 exam / tmp
       * 都按它装配；不绑定就是真的没有能力，而不是给一个调用必失败的空壳。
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
       * 原话透传：`refMessageIds` 里的消息原文由宿主原样带过去（role 改不了），
       * `text` 只作补充。`messageId` 是单条旧口径，并入同一条通道，老提示词不失效。
       */
      const refIds = normalizeRefMessageIds({ refMessageIds: input.refMessageIds, messageId: input.messageId })
      const quoted: ConversationMessage[] = []
      for (const id of refIds) {
        const message = deps.roleMessage(id)
        if (!message) {
          /* 引用找不到 ≠ 空派活：旧码 WORK_SEND_EMPTY 会让 role 补一段正文重试，仍然失败 */
          return { ok: false, code: 'WORK_REF_NOT_FOUND', error: '当前 role 会话里找不到消息「' + id + '」；refMessageIds 只能引用本会话的消息 id，不确定就把用户原话写进 text 再派单。' }
        }
        quoted.push(message)
      }
      /*
       * role 也可能不改写正文、只把用户原话通过 refMessageIds 带过来：这时 node=…
       * 在引用消息里。补一次扫描，否则 work 有任务却拿不到节点，exam / tmp 又变空。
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
       * 上下文满 100k：work 层不压缩，只能弃用。删除前必须确认它不在跑、也没有未提交
       * task——这两样都会随删除一起丢。安全时删旧建新，本次派单落到新 work（名字沿用，
       * 回执的 id 是新的）；不安全时拒绝，让 role 先收口/提交或显式停止。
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
        // 先落 task 再落消息：消息一进入 history，模型就能看到对应清单
        patch(w.id, (cur) => ({ ...cur, task: workflowTask, lastActiveAt: Date.now() }))
      }

      /*
       * 来源上下文：Runtime 在本轮 loop 里绑定（哪条通道喊的这一轮）。
       * 派单时快照到 WorkSession.origin，之后 work 每一次 host.send 都把它原样带回，
       * role 于是永远知道「这条任务该回哪条通道」——不再靠翻最近一条入站消息猜。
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
       * 双区块正文（见 roleWork/inboundBody）：用户原话在前（宿主原样渲染，role 改不了），
       * role 的补充在后。role 忘写补充也照样能派单，只是 work 看到的就是纯原话。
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
        // 引用消息的附件全部并进来：work 要能直接读用户发的图 / 文件，不必再向 role 索要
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
        // 运行中：任务消息不能先落库，和注入一起排队；到跳边界 flush 完当前 parts 再 append。
        // 否则本次已实发的 assistant 消息会被新任务挤到后面，下次重建历史时前缀从中间分叉。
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

/** 从 work 的历史里读上下文占用：优先实时 runUsage，其次最近一条带 usage 的 assistant 消息 */
export function workContextTokens(w: WorkSession): number {
  const live = w.runUsage?.contextTokens
  if (typeof live === 'number' && live > 0) return live
  for (let i = w.messages.length - 1; i >= 0; i--) {
    const used = w.messages[i]?.usage?.contextTokens
    if (typeof used === 'number' && used > 0) return used
  }
  // 没有任何服务端 usage（本地假流 / 个别中转）时按字符粗估；宁大勿小，避免误复用满上下文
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


