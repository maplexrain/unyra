/**
 * useAgent 的**会话级副作用**：会话落库（persist）、起名与 work 管理器。
 *
 * work 管理器一段 role 对话一个、跨轮存活：role 在轮内 create/send 的 work 会继续在后台跑，
 * 交付通过 Work 通道回到 role（见 learn/roleWork/dispatch）。
 */
import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react'
import type { AgentEvent, AgentPart, Conversation } from '../../agent/types'
import { agentNameOf, baseVoiceOfAgent, profileOf, type AgentProfileId } from '../../agent/agentProfile'
import { loadAgentSettings } from '../../agent/settings'
import { agentEntityOf } from '../../agent/entity'
import { personalMemoryOf } from '../memory'
import { applyEvent } from '../agent/events'
import { createWorkManager, type WorkManager } from '../../agent/work/manager'
import { buildPromptFileSystem } from '../ai/promptFiles'
import { strategyPromptOf } from '../../agent/strategy'
import { skillFrontmatterSection, touchAgentSkills } from '../../agent/skillStore'
import { conversationById } from '../v4/view'
import { generateConversationTitle, firstUserMessageText, namingSource } from '../title'
import { maybeAutoNameGoal } from '../goalTitle'
import type { LearnStore } from '../types'
import { conversationMessageById, inboundEnvelope, kindMarkOf, outboundEnvelope, peerOf, groupPeer, userPeer } from '../roleWork/channels'
import { activeOriginOf } from '../roleWork/origin'
import { deliverInbound } from '../roleWork/dispatch'
import { roleOfConversation } from '../roleWork/roles'
import { conversationLink } from '../roleWork/binding'

export interface WorkRunSlot {
  conversationId: string
  workId: string
  runId: string
  /** 这一轮 work 开始流式的时刻：实时消息行也拿它当时间戳，不用 MAX_SAFE_INTEGER 假值 */
  ts: number
  parts: AgentPart[]
}

/** 会话落库、起名与 work 管理器 */
export function useAgentSession(deps: {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  workManagersRef: { current: Map<string, WorkManager> }
  setWorkRuns: Dispatch<SetStateAction<WorkRunSlot[]>>
}) {
  const { getLatest, set, workManagersRef, setWorkRuns } = deps

  const persist = useCallback(
    (next: Conversation) => {
      const s = getLatest()
      const exists = s.conversations.some((c) => c.id === next.id)
      const conversations = exists
        ? s.conversations.map((c) => (c.id === next.id ? next : c))
        : [...s.conversations, next]
      set({ ...s, conversations })
    },
    [getLatest, set],
  )

  const namingRef = useRef(new Set<string>())
  const nameConversation = useCallback(
    (conv: Conversation) => {
      /*
       * 目标名与对话名是两条独立的旁路：对话已经有标题（比如从历史恢复）时，
       * 目标仍可能停在「新目标 [n]」，不能因为第一行的 early return 就跳过。
       * 只用**用户真正说出来的第一条消息**，自动开讲的隐藏指令不算（否则会起出
       * 「学习大纲」这种名字）。
       */
      const first = firstUserMessageText(conv)
      if (first) {
        void maybeAutoNameGoal({
          getLatest,
          set,
          goalId: conv.goalId,
          text: first,
        })
      }

      if (conv.title || namingRef.current.has(conv.id)) return
      const goal = getLatest().goals.find((g) => g.id === conv.goalId)
      const source = namingSource(conv, goal?.question ?? '')
      if (!source) return
      namingRef.current.add(conv.id)
      void generateConversationTitle({ text: source })
        .then((title) => {
          const cur = conversationById(getLatest(), conv.id)
          if (!cur || cur.title) return
          persist({ ...cur, title })
        })
        .catch((err: unknown) => {
          console.warn('[agent] 对话起名失败', err)
        })
        .finally(() => namingRef.current.delete(conv.id))
    },
    [getLatest, persist, set],
  )

  const getOrCreateWorkManager = useCallback(
    (conversationId: string): WorkManager => {
      let m = workManagersRef.current.get(conversationId)
      if (!m) {
        const stored = conversationById(getLatest(), conversationId)
        const convAgent = roleOfConversation(stored)
        /** 外部智能体的会话 voice 仍是 tutor，但 profile / 实体 / 工作流按自己的 id */
        const externalId = stored?.agentId
        const roleId = baseVoiceOfAgent(externalId ?? convAgent, profileOf(loadAgentSettings(), externalId ?? convAgent))
        const roleName = agentNameOf(
          profileOf(loadAgentSettings(), externalId ?? convAgent),
          externalId ?? roleId,
        )
        m = createWorkManager({
          roleId,
          external: !!externalId,
          roleName,
          roleConversationId: conversationId,
          goalId: stored?.goalId,
          getWorks: () => conversationById(getLatest(), conversationId)?.works?.sessions ?? [],
          setWorks: (update) => {
            const cur = conversationById(getLatest(), conversationId)
            if (!cur) return
            const sessions = update(cur.works?.sessions ?? [])
            persist({ ...cur, works: sessions.length ? { sessions } : undefined })
          },
          buildSystem: (role) => {
            const s = loadAgentSettings()
            const entityId = (externalId ?? role) as AgentProfileId
            const profile = profileOf(s, entityId)
            // 顺手对个账：用户可能刚把 skill 目录丢进去，后台补扫一次（不阻塞本轮）
            touchAgentSkills()
            return [
              buildPromptFileSystem(entityId, 'work', s.promptFiles, profile.prompts ?? []),
              // work 初始化即注入当前选中的 work 层策略；之后每次新建 work 都取最新选择
              strategyPromptOf(profile, 'work'),
              // 策略之后注入该 agent 持有的 skill 的 YAML frontmatter（正文不进上下文）
              skillFrontmatterSection(entityId),            ]
              .filter(Boolean)
              .join('\n\n')
          },
          resolveWorkflow: (id) => {
            const s = loadAgentSettings()
            const entity = agentEntityOf(
              s,
              externalId ?? roleId,
              personalMemoryOf(getLatest(), externalId ?? roleId),
            )
            return entity.workflows.find((w) => w.id === id) ?? null
          },
          link: () => conversationLink(conversationId),
          /*
           * 派单来源上下文：Runtime 在这里绑定一次，随 WorkSession.origin 持久化。
           * work 回包时把它原样带回，role 于是永远知道该回哪条通道——
           * 这是替换「靠最近一条入站 channel 猜」的机器层保证（见 roleWork/origin）。
           */
          originOf: () => {
            const conv = conversationById(getLatest(), conversationId)
            const active = activeOriginOf(conv?.channels)
            const channel = active?.channel ?? conversationLink(conversationId)?.channel ?? 'user'
            if (channel === 'agent') {
              // 被另一位 role 喊起来：这单活是替它补能力，结果回给它，不进用户视野
              return {
                channel: 'agent' as const,
                replyMode: 'internal_assist' as const,
                ...(active?.delegatorRoleId ? { delegatorRoleId: active.delegatorRoleId } : {}),
                ...(active?.originMessageId ? { originMessageId: active.originMessageId } : {}),
              }
            }
            if (channel === 'group') {
              const peer = groupPeer()
              return {
                channel: 'group' as const,
                replyMode: active?.replyMode === 'internal_assist' ? ('internal_assist' as const) : ('user_facing' as const),
                peerId: peer.id,
                peerName: peer.name,
                ...(active?.originMessageId ? { originMessageId: active.originMessageId } : {}),
              }
            }
            const user = userPeer()
            return {
              channel: 'user' as const,
              replyMode: active?.replyMode === 'internal_assist' ? ('internal_assist' as const) : ('user_facing' as const),
              peerId: user.id,
              peerName: user.name,
              ...(active?.originMessageId ? { originMessageId: active.originMessageId } : {}),
            }
          },
          roleMessage: (messageId) =>
            conversationMessageById(conversationById(getLatest(), conversationId)?.messages ?? [], messageId),
          appendOutbound: (work, text, meta) => {
            const cur = conversationById(getLatest(), conversationId)
            if (!cur) return
            const from = peerOf('agent', roleId, roleName)
            const to = peerOf('work', work.id, work.name)
            const envelope = outboundEnvelope({
              channel: 'work',
              from,
              to,
              text,
              ...(meta.quoteMessageId ? { quoteMessageId: meta.quoteMessageId } : {}),
              ...(meta.auto ? { auto: true } : {}),
              ...(meta.extra ? { extra: meta.extra } : {}),
            })
            persist({ ...cur, channels: [...(cur.channels ?? []), envelope].slice(-200), updatedAt: Date.now() })
          },
          deliverToRole: (work, text, meta) => {
            const from = peerOf('work', work.id, work.name)
            const to = peerOf('agent', work.roleId, roleName)
            const envelope = inboundEnvelope({
              channel: 'work',
              from,
              to,
              text,
              ...(meta.auto ? { auto: true } : {}),
              ...(meta.extra ? { extra: meta.extra } : {}),
              ...(meta.delivery ? { delivery: meta.delivery } : {}),
              ...(meta.kind ? { workKind: meta.kind } : {}),
              ...(meta.internalNotes ? { internalNotes: meta.internalNotes } : {}),
              ...(meta.originContext ? { originContext: meta.originContext } : {}),
            })
            deliverInbound(
              {
                conversationId: work.roleConversationId,
                role: work.roleId,
                text,
                stamp: {
                  channel: 'work',
                  from,
                  to,
                  ts: envelope.ts,
                  envelopeId: envelope.id,
                  ...(meta.delivery ? { delivery: meta.delivery } : {}),
                  /* 来源上下文与回包性质都写进来源戳：role 的每一次后续判断都以它为准 */
                  ...(meta.originContext ? { originContext: meta.originContext } : {}),
                  ...(meta.kind ? { workKind: meta.kind } : {}),
                  ...(meta.originContext?.replyMode && meta.originContext.replyMode === 'internal_assist'
                    ? { replyMode: 'internal_assist' as const }
                    : {}),
                },
                envelopeId: envelope.id,
                ...(meta.delivery ? { delivery: meta.delivery } : {}),
                ...(meta.quoteMessageId ? { mark: kindMarkOf(meta.kind) } : {}),
              },
              envelope,
            )
          },
          onEvent: (workId, runId, e) => {
            setWorkRuns((prev) => workEventSlot(prev, conversationId, workId, runId, e))
          },
          onRunEnd: (_workId, runId) => {
            setWorkRuns((prev) => prev.filter((r) => r.runId !== runId))
          },
        })
        workManagersRef.current.set(conversationId, m)
      }
      return m
    },
    [getLatest, persist, workManagersRef, setWorkRuns],
  )

  return { persist, nameConversation, getOrCreateWorkManager }
}

/** 给 work 的实时事件补一条（宿主用来在页签上渲染） */
export function workEventSlot(
  prev: WorkRunSlot[],
  conversationId: string,
  workId: string,
  runId: string,
  e: AgentEvent,
): WorkRunSlot[] {
  const cur = prev.find((r) => r.runId === runId)
  const parts = cur ? [...cur.parts] : []
  applyEvent(parts, e)
  return cur
    ? prev.map((r) => (r.runId === runId ? { ...r, parts } : r))
    : [...prev, { conversationId, workId, runId, ts: Date.now(), parts }]
}
