/**
 * Tool card title: turn the tool name and arguments into a plain sentence.
 *
 * Moved out of AgentPanel (it lived next to that card); pure functions here, no React.
 */

import { t } from '../../../i18n'

/**
 * Tool card title.
 *
 * Only one execute remains now; showing just 'run code' says nothing. Its description
 * argument was meant to name this step, so it is used directly as the title. Sessions saved
 * the old pre-refactor tool name, so the mapping table is kept — history messages must
 * still be readable.
 */
const LEGACY_TOOL_LABEL: Record<string, string> = {
  /* English source strings are the i18n keys (translated at the use site via t(); the Chinese
     lives in src/i18n/zh/agent-ui.ts under the legacy-tool-name section) */
  'note:read': 'Read note',
  'note:read_range': 'Read note excerpt',
  'note:replace': 'Update note',
  'note:append': 'Append content',
  'description:read': 'Read description',
  'description:update': 'Update description',
  'exam:create': 'Generate exam paper',
  'exam:read': 'Read exam paper',
  'exam:grade': 'Submit grading',
  note: 'Note',
  description: 'Description',
  exam: 'Exam paper',
  read_note: 'Read note',
  read_note_range: 'Read note excerpt',
  update_note: 'Update note',
  update_note_range: 'Edit a note range',
  append_note: 'Append content',
  read_description: 'Read description',
  update_description: 'Update description',
  create_exam: 'Generate exam paper',
  read_exam: 'Read exam paper',
  grade_exam: 'Submit grading',
}

/** Tool arguments may still be incomplete mid-stream; treat a parse failure as none */
function toolArgs(args: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(args)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function toolLabel(name: string, args: string): string {
  const parsed = toolArgs(args)
  if (name === 'execute') {
    const what = String(parsed.description ?? '').trim()
    return what || t('Execute code')
  }
  if (name === 'rexecute') {
    const what = String(parsed.description ?? '').trim()
    return what || t('Retry with regex replace')
  }
  const action = String(parsed.action ?? '')
  const key = action ? name + ':' + action : name
  const label = LEGACY_TOOL_LABEL[key] ?? LEGACY_TOOL_LABEL[name]
  if (label) return t(label)
  return action ? name + ' · ' + action : name
}
