/**
 * Grouping of consecutive messages from the same agent in the list.
 *
 * Only messages actually sent by a role take part in stacking; user messages, agent changes,
 * topic changes, and setting-change bubbles cut the current group. Setting bubbles are
 * configuration receipts, not conversation cards, so they always stand alone. Ask forms are
 * messages of the same agent and do not split the group.
 *
 * The agent-settings message stands alone for the same reason and a stronger one: it is a window
 * (a full settings page several hundred pixels tall), so stacking it into a deck would shrink it to
 * a title card and hide the thing the person just asked for.
 */
export interface StackMessageLike {
  id: string
  from: { kind: string; id: string }
  ask?: unknown
  setting?: unknown
  agentSettings?: unknown
  /** A web page the agent opened: a browser canvas, never a title card in a deck */
  web?: unknown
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

/** Agent identity: roles only; user / group / work messages do not take part in consecutive stacking */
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
    if (!agentId || message.setting || message.agentSettings || message.web) {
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
