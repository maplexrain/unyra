/**
 * Decide from a mind message whether this execute started a work.
 *
 * The only execution tool now is `execute` (older sessions may have `rexecute`): the real
 * dispatch happens in the code body's `api.work.create` / `api.work.send`, and the
 * equivalent `api.chat.send({ channel: "work" })`. This is only a UI observation point:
 * it does not parse delivery results or rewrite the message; a false positive only inserts
 * one extra read-only list block and does not affect the context.
 */
import type { ConversationMessage } from '../../../agent/types'

function bodyOf(args: string): string {
  try {
    const parsed: unknown = JSON.parse(args)
    if (parsed && typeof parsed === 'object' && typeof (parsed as { body?: unknown }).body === 'string') {
      return (parsed as { body: string }).body
    }
  } catch {
    // Arguments may still be incomplete mid-stream: scan the original text; if not found, let it be.
  }
  return args
}

/** Whether this execution snippet dispatches work (create / send, or chat.send to the work channel) */
export function isWorkDispatchCode(args: string): boolean {
  const body = bodyOf(args)
  if (/\bapi\.work\.(create|send)\s*\(/.test(body)) return true
  // chat.send to the work channel: channel and work may be separated by other fields; only require both in the same call snippet.
  return /\bapi\.chat\.send\s*\(/.test(body) && /channel\s*:\s*(['"])work\1/.test(body)
}

/** Whether this message carries an execute call that starts a work (used to insert an observation list right after it) */
export function isWorkDispatchMessage(m: ConversationMessage): boolean {
  return m.parts.some(
    (p) => p.type === 'tool' && (p.name === 'execute' || p.name === 'rexecute') && isWorkDispatchCode(p.args),
  )
}
