import { streamChatWith } from '../../ai/client'
import { hasApiKey, loadAiSettings, resolveGlobal } from '../../ai/settings'
import type { ChatMessage } from '../../ai/types'
import { t } from '../../i18n'

export interface StreamAiqaAnswerOptions {
  systemPrompt: string
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
  onDelta: (delta: string) => void
  onReasoningDelta?: (delta: string) => void
  signal?: AbortSignal
}

/**
 * Standalone AI assessment agent: it does not reuse the tutor agent context; it calls the configured
 * global model directly for Q&A assessment.
 */
export async function streamAiqaAnswer(opts: StreamAiqaAnswerOptions): Promise<string> {
  const settings = loadAiSettings()
  if (!hasApiKey(settings)) {
    throw new Error(t('No API key configured; add one in Settings - Models.'))
  }

  const { provider, model, effort } = resolveGlobal(settings)

  const apiMessages: ChatMessage[] = [
    { role: 'system', content: opts.systemPrompt },
    ...opts.messages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
  ]

  const result = await streamChatWith(provider, model, {
    messages: apiMessages,
    reasoningEffort: effort === 'max' ? 'low' : effort,
    temperature: 0.6,
    signal: opts.signal,
    purpose: 'chat',
    onDelta: (d) => {
      if (d.content) opts.onDelta(d.content)
      if (d.reasoning && opts.onReasoningDelta) opts.onReasoningDelta(d.reasoning)
    },
  })

  return result.content
}
