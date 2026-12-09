/**
 * 编辑器文本的规范形式与换行风格。
 *
 * CodeMirror 的 `Text` 只以 `\n` 分行：`EditorState.create({ doc: 'a\r\nb' })`
 * 读进来就是 `a\nb`，`\r\n` / `\r` 都会被折成 `\n`。因此「编辑器里的正文」与
 * 「磁盘 / store 里的基准正文」不能拿原始字符串直接比：一份 Windows 的 CRLF
 * 文件刚打开就会被判成「改过」，页签上无端亮起未保存圆点。
 *
 * 所有跨这道边界的比较都先过 `normalizeEditorText`；保存要写回原文件时再用
 * `withLineEnding` 还原它原来的换行风格，避免一次保存把整个文件的换行都换掉。
 */

/** 把 CRLF / CR 统一成 LF（CodeMirror 内部使用的规范形式） */
export function normalizeEditorText(text: string): string {
  return text.indexOf('\r') === -1 ? text : text.replace(/\r\n?/g, '\n')
}

/** 两份正文在编辑器语义下是否相同（只差换行风格不算改动） */
export function sameEditorText(a: string, b: string): boolean {
  return a === b || normalizeEditorText(a) === normalizeEditorText(b)
}

/** 一段正文的换行风格：取第一个换行；没有换行按 LF */
export function lineEndingOf(text: string): '\r\n' | '\r' | '\n' {
  const r = text.indexOf('\r')
  const n = text.indexOf('\n')
  if (r === -1) return '\n'
  if (n === -1) return '\r'
  if (r < n) return text[r + 1] === '\n' ? '\r\n' : '\r'
  return '\n'
}

/** 把一段（通常来自编辑器的）LF 正文写成指定换行风格 */
export function withLineEnding(text: string, ending: '\r\n' | '\r' | '\n'): string {
  const lf = normalizeEditorText(text)
  return ending === '\n' ? lf : lf.replace(/\n/g, ending)
}
