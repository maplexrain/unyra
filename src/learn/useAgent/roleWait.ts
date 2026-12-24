/**
 * Role-level `api.wait`: sleep that ends early when the next instruction arrives.
 *
 * A plain sleep used to run to the end even when the role's next message had already landed,
 * which cost a real run ~90 s (2026-12-24 feedback). Polling the conversation ledger keeps the
 * wait cheap but interruptible without wiring an event bus through every append path.
 */
import type { SandboxWaitOutcome } from '../../agent/sandbox/types/options'
import type { LearnStore } from '../types'

const POLL_MS = 400
const PREVIEW_CHARS = 300

export function createRoleWait(opts: {
  getLatest: () => LearnStore
  conversationId?: string
  signal?: AbortSignal
}): (ms: number) => Promise<SandboxWaitOutcome> {
  const { getLatest, conversationId, signal } = opts

  const conversationOf = () =>
    conversationId ? getLatest().conversations.find((c) => c.id === conversationId) : null

  // direction:in = addressed to this role; its own sends are direction:out
  const inboundId = (): string | null => {
    const list = conversationOf()?.channels ?? []
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (list[i].direction === 'in') return list[i].id
    }
    return null
  }

  return (ms) =>
    new Promise<SandboxWaitOutcome>((resolve, reject) => {
      const startedAt = Date.now()
      const baseline = inboundId()
      const finish = (interrupted: boolean) => {
        cleanup()
        if (!interrupted) {
          resolve({ waitedMs: Date.now() - startedAt })
          return
        }
        const latest = [...(conversationOf()?.channels ?? [])].reverse().find((m) => m.direction === 'in')
        resolve({
          waitedMs: Date.now() - startedAt,
          interrupted: true,
          ...(latest
            ? {
                message: {
                  id: latest.id,
                  from: latest.from.name,
                  text: (latest.text ?? '').replace(/\s+/g, ' ').trim().slice(0, PREVIEW_CHARS),
                },
              }
            : {}),
        })
      }
      const timer = setTimeout(() => finish(false), ms)
      const poll = setInterval(() => {
        if (inboundId() !== baseline) finish(true)
      }, POLL_MS)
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
    })
}