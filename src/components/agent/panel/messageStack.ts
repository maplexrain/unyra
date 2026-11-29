/**
 * 消息列表里的「连续同一位 agent」分组。
 *
 * 只有真正由 role 发出的消息才参与堆叠；用户发言或换人 / 换话题会把当前一组切断。
 * ask 表单也是同一位 agent 的消息，不额外断组。
 */
export interface StackMessageLike {
  id: string
  from: { kind: string; id: string }
  ask?: unknown
}

export interface SingleMessageGroup<T> {
  kind: 'single'
  message: T
}

export interface StackMessageGroup<T> {
  kind: 'stack'
  key: string
  agentId: string
  messages: T[]
}

export type MessageGroup<T> = SingleMessageGroup<T> | StackMessageGroup<T>

/** agent 身份：role 才有；用户 / 群 / work 都不参与连续堆叠 */
export function stackAgentIdOf(message: StackMessageLike): string | null {
  if (message.from.kind !== 'role') return null
  return message.from.id || null
}

export function groupAgentMessages<T extends StackMessageLike>(messages: T[]): MessageGroup<T>[] {
  const out: MessageGroup<T>[] = []
  let run: T[] = []
  let runAgent = ''

  const flush = () => {
    if (!run.length) return
    if (run.length === 1) out.push({ kind: 'single', message: run[0] })
    else out.push({ kind: 'stack', key: 'stack:' + run[0].id, agentId: runAgent, messages: run })
    run = []
    runAgent = ''
  }

  for (const message of messages) {
    const agentId = stackAgentIdOf(message)
    if (!agentId) {
      flush()
      out.push({ kind: 'single', message })
      continue
    }
    if (run.length && runAgent !== agentId) flush()
    runAgent = agentId
    run.push(message)
  }
  flush()
  return out
}
