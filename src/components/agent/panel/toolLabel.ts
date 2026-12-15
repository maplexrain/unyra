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
  /* Chinese labels are translated at the use site via t() (the key is the Chinese original here, registered in src/i18n/en/agent-ui.ts) */
  'note:read': '读取笔记',
  'note:read_range': '读取笔记片段',
  'note:replace': '更新笔记',
  'note:append': '追加内容',
  'description:read': '读取描述',
  'description:update': '更新描述',
  'exam:create': '生成试卷',
  'exam:read': '读取试卷',
  'exam:grade': '提交阅卷',
  note: '笔记',
  description: '描述',
  exam: '试卷',
  read_note: '读取笔记',
  read_note_range: '读取笔记片段',
  update_note: '更新笔记',
  update_note_range: '局部修改笔记',
  append_note: '追加内容',
  read_description: '读取描述',
  update_description: '更新描述',
  create_exam: '生成试卷',
  read_exam: '读取试卷',
  grade_exam: '提交阅卷',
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
    return what || t('执行代码')
  }
  if (name === 'rexecute') {
    const what = String(parsed.description ?? '').trim()
    return what || t('正则替换重试')
  }
  const action = String(parsed.action ?? '')
  const key = action ? name + ':' + action : name
  const label = LEGACY_TOOL_LABEL[key] ?? LEGACY_TOOL_LABEL[name]
  if (label) return t(label)
  return action ? name + ' · ' + action : name
}
