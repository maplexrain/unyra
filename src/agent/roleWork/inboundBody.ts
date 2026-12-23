/**
 * **Protocol rendering** of work's inbound body: split the role's words and the user's
 * original words into two non-confusable blocks.
 *
 * Why two blocks (2026-12-02 execution book 1.2): previously, when the role dispatched a
 * task it had to restate the user's original words in its own words, so what work received
 * was "a requirement translated by the role" — the role added its own preferences and
 * dropped conditions it considered unimportant, and user intent was rewritten on the first
 * hop. The protocol now separates the two:
 * - `<referenced_user_messages>`: user original words + attachments, **copied verbatim**,
 *   the role cannot change them;
 * - `<from_role>`: the role's own supplement (why dispatched, what form, where the boundary
 *   is).
 *
 * Pure function, does not touch the store: the body is assembled only here, shared by manager
 * and tests.
 */
import type { ConversationMessage } from '../types'
import { attachmentMetaLines, isTempAttachmentPath, tempAttachmentToolHint } from '../attachmentMeta'

/** Max user messages carried verbatim per work.send: more dilutes the task focus */
export const MAX_REFERENCED_MESSAGES = 4

export const REFERENCED_OPEN = '<referenced_user_messages>'
export const REFERENCED_CLOSE = '</referenced_user_messages>'
export const FROM_ROLE_OPEN = '<from_role>'
export const FROM_ROLE_CLOSE = '</from_role>'
export const PRIOR_CONTEXT_OPEN = '<prior_context>'
export const PRIOR_CONTEXT_CLOSE = '</prior_context>'
/** Cap the role-supplied digest so a pasted transcript cannot crowd out the current task */
const MAX_PRIOR_CONTEXT_CHARS = 6000

/** Upper limit for original text the model-side receipt can copy directly: an overlong original is truncated and explicitly marked, avoiding a forged "full quote" */
const MAX_QUOTED_CHARS = 3000

/** Plain text of one message (the text parts in parts joined; tools/thoughts do not enter) */
export function plainTextOfMessage(message: ConversationMessage): string {
  return message.parts
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')
    .trim()
}

/** ISO timestamp for an observed event; never fabricated — only called with real `ts` values */
export function isoTimestamp(ts: number): string {
  return new Date(ts).toISOString()
}

/**
 * Normalize `refMessageIds`: drop empties, dedupe, truncate to 4.
 * `messageId` (single legacy form) is merged in as the first entry, so old prompts and old
 * calls keep working.
 */
export function normalizeRefMessageIds(input: { refMessageIds?: unknown; messageId?: unknown }): string[] {
  const raw: string[] = []
  if (Array.isArray(input.refMessageIds)) {
    for (const item of input.refMessageIds) {
      if (typeof item === 'string' && item.trim()) raw.push(item.trim())
    }
  } else if (typeof input.refMessageIds === 'string' && input.refMessageIds.trim()) {
    // The model often writes a single id as a string; accept it tolerantly, do not drop the original over a shape issue
    raw.push(input.refMessageIds.trim())
  }
  if (typeof input.messageId === 'string' && input.messageId.trim()) raw.unshift(input.messageId.trim())
  const uniq = raw.filter((id, index) => raw.indexOf(id) === index)
  return uniq.slice(0, MAX_REFERENCED_MESSAGES)
}

/**
 * Attachment metadata in the reference block. Temp-directory attachments carry their tool path /
 * MIME / size / dimensions so the work layer can read them on demand with api.files.read / api.see.
 */
function attachmentsNoteOf(message: ConversationMessage): string {
  const images = message.images ?? []
  const files = message.files ?? []
  if (!images.length && !files.length) return ''
  const lines = attachmentMetaLines(images, files)
  const hasTemp =
    images.some((img) => isTempAttachmentPath(img.path)) || files.some((f) => isTempAttachmentPath(f.path))
  const body = lines.join('; ')
  return hasTemp ? `${body}\n(${tempAttachmentToolHint('work')})` : body
}

/**
 * Render `<referenced_user_messages>`: one block per entry, with message id and source time.
 *
 * Why not one line "user said: …": work needs to refer back by id ("the third section in
 * the user's second message"), so the id must appear in the reference block.
 */
export function renderReferencedUserMessages(messages: readonly ConversationMessage[]): string {
  if (!messages.length) return ''
  const blocks = messages.map((message, index) => {
    const raw = plainTextOfMessage(message)
    const clipped = raw.length > MAX_QUOTED_CHARS ? raw.slice(0, MAX_QUOTED_CHARS) + '\n… (original too long, truncated here)' : raw
    const note = attachmentsNoteOf(message)
    const head = `[${index + 1}] id:${message.id} sentAt:${isoTimestamp(message.ts)}`
    return [head, clipped || '(This message has no text, only attachments)', note ? 'Attachments: ' + note : ''].filter(Boolean).join('\n')
  })
  return REFERENCED_OPEN + '\nUser\'s original words (verbatim, ordered by message id):\n\n' + blocks.join('\n\n') + '\n' + REFERENCED_CLOSE
}

/** Render `<prior_context>`: the role's digest of earlier events/deliveries; absent when empty */
export function renderPriorContext(history: string): string {
  const raw = history.trim()
  if (!raw) return ''
  const body =
    raw.length > MAX_PRIOR_CONTEXT_CHARS
      ? raw.slice(0, MAX_PRIOR_CONTEXT_CHARS) + '\n… (digest truncated; ask the role for the missing detail)'
      : raw
  return (
    PRIOR_CONTEXT_OPEN +
    '\nPrior context digest from the role (background facts, earlier deliveries, ids; does not override the user\'s original words):\n\n' +
    body +
    '\n' +
    PRIOR_CONTEXT_CLOSE
  )
}

/** Render `<from_role>`: the role's own supplement; the whole block is absent when there is no supplement, avoiding an empty shell */
export function renderFromRole(text: string, roleName: string): string {
  const body = text.trim()
  if (!body) return ''
  return FROM_ROLE_OPEN + '\nDispatch note from ' + (roleName || 'role') + ' (supplementary context; does not override the user\'s original words above):\n\n' + body + '\n' + FROM_ROLE_CLOSE
}

/**
 * Assemble one work inbound body.
 *
 * Order is fixed as "user original words → role supplement → workflow/task summary": the
 * original words come first, so work's first glance is what the user actually said; the role's
 * supplement only explains context.
 */
export function buildWorkInboundBody(input: {
  /** The role's own words (may be empty: pure forwarding of the original is also a valid dispatch) */
  roleText?: string
  roleName: string
  /** Human-readable work name; rendered in the dispatch header so the work knows its own label (feedback reports: dispatch carried only workId) */
  workName?: string
  referenced?: readonly ConversationMessage[]
  /** Role-supplied digest of prior context (recent messages, deliveries, ids) */
  history?: string
  /** Workflow task summary (present only when there is a workflow) */
  taskNote?: string
  /** Time this dispatch message was written (epoch ms), rendered as an ISO header */
  sentAt?: number
}): string {
  const workLabel = input.workName?.trim() ? ' | work "' + input.workName.trim() + '"' : ''
  const header = input.sentAt ? '[dispatchedAt ' + isoTimestamp(input.sentAt) + workLabel + ']' : ''
  return [
    header,
    renderReferencedUserMessages(input.referenced ?? []),
    renderPriorContext(input.history ?? ''),
    renderFromRole(input.roleText ?? '', input.roleName),
    input.taskNote ?? '',
  ]
    .filter(Boolean)
    .join('\n\n')
}
