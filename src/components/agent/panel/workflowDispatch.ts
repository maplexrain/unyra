/**
 * Workflow dispatches are ordinary user-channel messages by design: the host writes the
 * startup data into the relay, then posts one natural-language sentence quoting that entry.
 * There is no extra field on the message, so the renderer recognizes the dispatch by the
 * stable shape the host writes — a user message whose body contains
 * `api.relay.get({ name: "wf.<workflow>.<stamp>" })`.
 *
 * This is intentionally a display-only check: it never changes routing, storage or the text.
 */
export interface WorkflowDispatchInfo {
  /** Relay entry name, e.g. wf.teach-node.mf8k2x9a */
  relayName: string
  /** Workflow label parsed from the sentence; empty when the copy is unexpected */
  label: string
}

const RELAY_CALL = /api\.relay\.get\(\{\s*name:\s*["'](wf\.[^"']+)["']\s*\}\)/

export function workflowDispatchOf(text: string): WorkflowDispatchInfo | null {
  if (!text) return null
  const call = RELAY_CALL.exec(text)
  if (!call) return null
  const label =
    /「([^」]+)」/.exec(text)?.[1]?.trim() ??
    /the "([^"]+)" workflow/i.exec(text)?.[1]?.trim() ??
    ''
  return { relayName: call[1], label }
}