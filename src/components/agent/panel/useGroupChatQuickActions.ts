/**
 * 群聊输入框的两个快捷动作：
 * - 空态提示词模板：整段填入，并选中 `[]` 占位；
 * - 建议气泡：填「@建议者 + 原话」并立即发给建议者。
 *
 * 这些动作只碰输入框和提交入口，抽出来是为了让 GroupChatPanel 继续保持在
 * 1000 行以内；面板本身仍负责提交、附件和消息渲染。
 */
import { useCallback } from 'react'
import type { ChannelMessage } from '../../../agent/types'
import type { AgentProfileId } from '../../../agent/agentProfile'
import { groupSuggestionPayload } from './groupSuggestion'

type Ref<T> = { current: T }
type Submit = (override?: { text: string; targets: AgentProfileId[] }) => void

export function useGroupChatQuickActions({
  inputRef,
  textRef,
  caretRef,
  voiceSpanRef,
  setText,
  setCaret,
  setForcePicker,
  setSuppressPicker,
  setActivePick,
  setError,
  submit,
  agents,
}: {
  inputRef: Ref<HTMLTextAreaElement | null>
  textRef: Ref<string>
  caretRef: Ref<number>
  voiceSpanRef: Ref<{ start: number; end: number } | null>
  setText: (value: string) => void
  setCaret: (value: number) => void
  setForcePicker: (value: boolean) => void
  setSuppressPicker: (value: boolean) => void
  setActivePick: (value: number) => void
  setError: (value: string) => void
  submit: Submit
  agents: readonly { id: string; name: string }[]
}) {
  const fill = useCallback(
    (value: string, selectStart: number, selectEnd: number) => {
      setText(value)
      setCaret(selectStart)
      textRef.current = value
      caretRef.current = selectStart
      voiceSpanRef.current = null
      setForcePicker(false)
      setSuppressPicker(false)
      setActivePick(0)
      setError('')
      requestAnimationFrame(() => {
        const el = inputRef.current
        if (!el) return
        el.focus()
        el.setSelectionRange(selectStart, selectEnd)
      })
    },
    [
      caretRef,
      inputRef,
      setActivePick,
      setCaret,
      setError,
      setForcePicker,
      setSuppressPicker,
      setText,
      textRef,
      voiceSpanRef,
    ],
  )

  const applyPromptTemplate = useCallback(
    (template: string) => {
      const placeholder = template.indexOf('[]')
      fill(
        template,
        placeholder >= 0 ? placeholder : template.length,
        placeholder >= 0 ? placeholder + 2 : template.length,
      )
    },
    [fill],
  )

  const suggestToAgent = useCallback(
    (m: ChannelMessage, suggestion: string) => {
      const payload = groupSuggestionPayload(m, suggestion, agents)
      if (!payload) return
      const { roleId, body } = payload
      fill(body, body.length, body.length)
      void submit({ text: body, targets: [roleId] })
    },
    [agents, fill, submit],
  )

  return { applyPromptTemplate, suggestToAgent }
}
