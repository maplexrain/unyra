/**
 * 聊天副栏的通道级状态：一个通道只留一枚 target，打开新内容直接覆盖。
 *
 * 从 AgentSlot 抽出，一是这块状态与布局无关，二是避免聊天工作台主文件继续膨胀。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChipPayload } from '../../../lib/chipSyntax'
import type { AgentTeamMode } from '../agent-team/conversationList'
import {
  CHAT_SIDE_EXIT_MS,
  dropChatSideTarget,
  putChatSideTarget,
  type ChatSideTarget,
} from '../../agent/panel/chatSidePane'

export function useChatSidePaneTargets(channelKey: string) {
  const [targets, setTargets] = useState<Record<string, ChatSideTarget>>({})
  const target = targets[channelKey] ?? null
  /** 正在播退场动画的通道；target 要等动画播完才真正删掉 */
  const [closingKey, setClosingKey] = useState<string | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closing = closingKey === channelKey && !!target

  const cancelClosing = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    setClosingKey(null)
  }

  const openers = useMemo(
    () => ({
      openDelivery: (payload: ChipPayload) => {
        if (closingKey === channelKey) cancelClosing()
        setTargets((prev) => putChatSideTarget(prev, channelKey, { kind: 'delivery', payload }))
      },
    }),
    // cancelClosing 只操作 ref 与 closingKey，随 channelKey 变化重建即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [channelKey, closingKey],
  )

  const openSettings = (agentId: AgentTeamMode) => {
    if (closingKey === channelKey) cancelClosing()
    setTargets((prev) =>
      putChatSideTarget(prev, channelKey, { kind: 'agentSettings', agentId }),
    )
  }

  const close = () => {
    if (!target || closing) return
    const channel = channelKey
    setClosingKey(channel)
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      setTargets((prev) => dropChatSideTarget(prev, channel))
      setClosingKey((key) => (key === channel ? null : key))
    }, CHAT_SIDE_EXIT_MS)
  }

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    }
  }, [])

  /** 删掉一位声部后，把所有通道里指向它的设置副栏一起收掉 */
  const clearAgentSettings = (agentId: AgentTeamMode) => {
    setTargets((prev) => {
      let changed = false
      const next = { ...prev }
      for (const key of Object.keys(next)) {
        const item = next[key]
        if (item.kind === 'agentSettings' && item.agentId === agentId) {
          delete next[key]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }

  return { target, closing, openers, openSettings, close, clearAgentSettings }
}
