/**
 * useAgent 导师轮的**流式循环**（从 useAgent.ts 原样搬出）：一次 runAgent 调用——
 * 「思考 → 工具 → 观察 → 再思考」跑到收口为止。这里负责：
 * - 每跳 usage 进 token 账（tally），实时速度与实时占用写回各自的会话槽；
 * - 流式片段进 parts 并更新 streaming 槽，里程碑事件触发立即落库（scheduleFlush）。
 *
 * 收口（落库、清槽、工作流出队、压缩应用）不在这里——那是 turnClose 的事。
 */

import type { Dispatch, SetStateAction } from 'react'
import { runAgent, type AgentInjection } from '../../agent/runtime'
import type { resolveGlobal } from '../../ai/settings'
import type { AgentPart, Conversation, MessageUsage } from '../../agent/types'
import type { AgentRunTarget } from '../agent/sandboxOps'
import { applyEvent } from '../agent/events'
import { toChatHistory } from '../agent/history'
import { loadImagesById, loadImagesFor } from '../images'
import type { StreamingSlot } from './slots'

/** 这一轮的 token 账（导师轮与自由聊天共用同一份 shape）：各跳 usage 的累计与最后一跳的即时速度 */
export interface AgentTurnTally {
  context: number
  total: number
  output: number
  read: number
  miss: number
  estimated: boolean
  turns: number
  tps: number
}

/**
 * 跑一轮导师对话的模型循环（runAgent）。调用方已把历史、工具、槽位初始化好；
 * 这个函数只负责「发请求 → 收事件 → 记账 → 更新流式槽」，直到这一轮自然收口
 * 或被中止（中止以异常的形式抛出，收口落库由调用方的 finally 接手）。
 */
export async function runTurnLoop(io: {
  global: ReturnType<typeof resolveGlobal>
  /** 上下文窗口大小：实时占用圆环与收口账都要它 */
  window: number
  /** 系统提示词（对话里固化的那份，见 assembleTurnEntry） */
  teacherSystem: string
  history: Conversation
  tools: Parameters<typeof runAgent>[0]['tools']
  ctrl: AbortController
  parts: AgentPart[]
  tally: AgentTurnTally
  convKey: string
  target: AgentRunTarget
  assistantId: string
  setStreaming: Dispatch<SetStateAction<Record<string, StreamingSlot>>>
  setTps: Dispatch<SetStateAction<Record<string, number>>>
  setLiveUsage: Dispatch<SetStateAction<Record<string, MessageUsage>>>
  scheduleFlush: (immediate: boolean) => void
  /**
   * 跳边界注入（见 agent/runtime 的介入通道）：Work 通道回传走这里——role 正在运行
   * 时，work 的 host.send 交付／Agent 通道来信在它当前轮的单次 loop 结束后插入、接着
   * 继续运行（宿主在回调里同步落库镜像片段，见 learn/roleWork/dispatch 与 agent/history）。
   */
  injections: () => Promise<AgentInjection | null>
}) {
  const { global, window, teacherSystem, history, tools, ctrl, parts, tally, convKey, target, assistantId, setStreaming, setTps, setLiveUsage, scheduleFlush, injections } = io
  await runAgent({
    provider: global.provider,
    model: global.model,
    // 工作流轮的档位由触发方按三态配置解析好传进来；聊天轮用全局滑条
    reasoningEffort: global.effort,
    /**
     * 系统提示词用**对话里固化的那份**（见上面的固化逻辑）：只描述目标、不含当前
     * 节点，切节点一字不变（前缀缓存不被整段作废）；节点背景不再随消息注入，
     * 模型需要时自己 api.node.list / 节点对象 content 现查。固化之后，这段对话
     * 生命周期内的 system 段逐字节稳定——设置中途改动也不会把进行中的对话前缀打断。
     */
    system: teacherSystem,
    /**
     * 历史里的图片要先读回内存：落盘的只有一条引用（见 agent/types 的 MessageImage），
     * 字节在 {目标}/images 下。调用方可能已经滤掉某些消息的 images（role 请求不挂用户附件），
     * 这里按滤过的列表读，滤掉的那部分不会被重新读回来。
     */
    messages: toChatHistory(
      history.messages,
      // role 请求不挂用户附件图片的字节：去掉 user 消息里的 images 再加载，
      // 但工具回传的图（res.read 看过的那张）仍保留，否则 role 会失忆。
      await loadImagesFor(
        history.messages.map((m) => (m.role === 'user' && m.images?.length ? { ...m, images: [] } : m)),
      ),
      { summary: history.summary, omitUserAttachments: true },
    ),
    // 工具附带的图片（res.read 看了张图）也要读成字节才能挂上：与用户消息里的图同一条路
    loadImages: loadImagesById,
    tools,
    ctx: { nodeId: target.nodeId, goalId: target.goalId },
    signal: ctrl.signal,
    /**
     * 动态提示词注入已退役（2026-11 全量静态提示词），通道现在只承载**Work 交付 /
     * Agent 来信**（host.send / chat.send → role 运行中 → 跳边界注入，见 learn/roleWork/dispatch）；
     * 宿主的回调负责镜像落库。回复里的 prompt-module 片段形态与 toChatHistory 的补发
     * 逻辑保留——老对话的历史里还有这种片段，还原口径不变（见 agent/history）。
     */
    injections,
    onEvent: (e) => {
      if (e.type === 'usage') {
        tally.turns++
        tally.context = e.usage.input
        tally.total += e.usage.input
        tally.output += e.usage.output
        tally.read += e.usage.cacheRead
        tally.miss += Math.max(0, e.usage.input - e.usage.cacheRead)
        tally.estimated = tally.estimated || e.usage.estimated === true
        // 留最后一跳的值：状态条要的是「现在吐字多快」，不是全程平均
        if (e.usage.tps) {
          tally.tps = e.usage.tps
          setTps((prev) => ({ ...prev, [convKey]: e.usage.tps as number }))
        }
        // 圆环的实时账：每跳结束就重算一份（与轮末落库的 shape 完全一致）
        setLiveUsage((prev) => ({
          ...prev,
          [convKey]: {
            contextTokens: tally.context,
            contextWindow: window,
            totalTokens: tally.total,
            outputTokens: tally.output,
            cacheReadTokens: tally.read,
            cacheMissTokens: tally.miss,
            estimated: tally.estimated,
            ...(tally.tps ? { tps: tally.tps } : {}),
          },
        }))
      } else if (e.type === 'pace') {
        // 输出中的实时估算：每秒一条，先撑起数字，结束时由精确值替换
        setTps((prev) => ({ ...prev, [convKey]: e.tps }))
      }
      applyEvent(parts, e)
      // 里程碑立即落库，流式内容节流（见 flushTurn 的说明）
      if (e.type === 'tool-call' || e.type === 'tool-result' || e.type === 'notice') scheduleFlush(true)
      else if (e.type === 'text' || e.type === 'thinking') scheduleFlush(false)
      setStreaming((prev) => ({ ...prev, [convKey]: { conversationId: convKey, messageId: assistantId, parts: [...parts] } }))
    },
  })
}
