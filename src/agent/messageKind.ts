/**
 * Injection category for hidden messages: workflow instruction, or prompt injection?
 *
 * On the UI this has only one landing point — **whether to draw that divider bar** (see
 * MessageBubble's HiddenDivider and useMessageList's segmentation). The two were mixed
 * before: when persona, doc format, skill library, and prompt module were injected together,
 * the divider label "Tutor persona · A | Doc format · B | Prompt module · C" overflowed,
 * though that bar should only answer "a workflow fired here".
 *
 * So they are split into two kinds:
 * - **Workflow instruction** (instruction): a user message that enters context whole when a
 *   workflow fires (lecture start / exam / grading / compaction…). It is a turn boundary; the
 *   UI draws a divider and the locate bar gives it an anchor.
 * - **Prompt injection** (prompt): persona / doc format / skill library / prompt module —
 *   supplements to context, not a turn separator; laid out alongside thoughts and tool
 *   calls in the UI.
 *
 * The reason the criterion lives here alone (rather than in the renderer) is the same as for
 * panel/partGroups: its failure mode is "the UI looks a bit off" — no error, no crash, only
 * tests can pin it down.
 */
import type { ConversationMessage, InjectKind } from './types'

/**
 * Which injection this message is; null when it is not a hidden injection (ordinary user
 * message, tutor reply).
 *
 * The explicit field wins. For legacy data (sessions persisted before this field existed),
 * infer from **existing markers**: persona / doc format / prompt module / skill library each
 * have their own identity fields (they dedupe by field anyway, see needsPersonaAnnounce etc.),
 * so inference is reliable and needs no migration. The remaining "hidden + mark" cases are
 * workflow instructions — exactly the rule before this field was added.
 */
export function injectKindOf(m: ConversationMessage): InjectKind | null {
  if (m.inject) return m.inject
  if (!m.hidden) return null
  if (m.persona || m.docFormat || m.promptModule || m.userInfo) return 'prompt'
  return m.mark ? 'instruction' : null
}

/** Workflow instruction: draw a divider, give the locate bar an anchor */
export function isInstructionMark(m: ConversationMessage): boolean {
  return injectKindOf(m) === 'instruction'
}

/**
 * Prompt injection: merged into the process group, no divider bar.
 *
 * Only hidden counts — prompt-module fragments in the body (mid-loop injection) are not
 * messages and go another route (see isProcessPart in panel/partGroups).
 */
export function isPromptInject(m: ConversationMessage): boolean {
  return injectKindOf(m) === 'prompt'
}
