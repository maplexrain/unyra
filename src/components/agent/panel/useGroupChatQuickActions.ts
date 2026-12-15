/**
 * Two quick actions for the group composer:
 * - Empty-state prompt template: fill the whole block and select the `[]` placeholder;
 * - Suggestion bubble: fill '@suggester + original line' and send it to the suggester right away.
 *
 * These actions only touch the composer and the submit entry; they were extracted so
 * GroupChatPanel can stay under the 1000-line limit. The panel itself still owns submission,
 * attachments and message rendering.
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
