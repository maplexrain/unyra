/**
 * LaTeX 源码的**低层扫描**：括号配对、命令名、环境范围、注释。
 *
 * 单独一层，是因为三件事都要在同一份「转义字符也算数」的规则下做：
 * 找参数（`{...}` / `[...]`）、找环境（`\begin{x}` 到配对的 `\end{x}`）、
 * 去注释（`%` 到行尾，但 `\%` 是正文里的百分号）。三处各写一遍，
 * 迟早出现「`\{` 被当成真的左括号」这种把整段吞掉的问题。
 *
 * 这一层不认识排版，只返回位置与原文；怎么渲染由 render.ts 决定。
 */

export interface GroupResult {
  /** 括号里面的原文（不含括号本身） */
  value: string
  /** 配对闭括号之后的位置 */
  end: number
}

/**
 * 从 `open` 处的左括号找到与它配对的那一个，返回其下标；找不到给 -1。
 * `\{`、`\}` 这类转义一律跳过——它们不是结构括号。
 */
export function findMatchingBracket(src: string, open: number): number {
  const pair: Record<string, string> = { '{': '}', '[': ']', '(': ')' }
  const openCh = src[open]
  const closeCh = pair[openCh]
  if (!closeCh) return -1
  let depth = 0
  for (let i = open; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === openCh) depth++
    else if (c === closeCh) {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/** 读一个必选参数 `{...}`；`index` 不在 `{` 上时返回 null（调用方自己决定要不要跳空白） */
export function readGroup(src: string, index: number): GroupResult | null {
  if (src[index] !== '{') return null
  const close = findMatchingBracket(src, index)
  if (close === -1) return null
  return { value: src.slice(index + 1, close), end: close + 1 }
}

/** 读一个可选参数 `[...]`；没有就是 null */
export function readOptionalGroup(src: string, index: number): GroupResult | null {
  if (src[index] !== '[') return null
  const close = findMatchingBracket(src, index)
  if (close === -1) return null
  return { value: src.slice(index + 1, close), end: close + 1 }
}

/** `\name` 的命令名：字母串（`textbf`），或单个非字母（`\\`、`\%`、`\'`） */
export function readCommandName(src: string, index: number): { name: string; end: number } | null {
  if (src[index] !== '\\') return null
  let i = index + 1
  if (i >= src.length) return { name: '', end: i }
  if (/[a-zA-Z]/.test(src[i])) {
    while (i < src.length && /[a-zA-Z]/.test(src[i])) i++
    return { name: src.slice(index + 1, i), end: i }
  }
  return { name: src[i], end: i + 1 }
}

/** 跳空白（含换行） */
export function skipWhitespace(src: string, index: number): number {
  let i = index
  while (i < src.length && /\s/.test(src[i])) i++
  return i
}

/**
 * 连续跳过 `count` 组参数（可选 `[...]` 与必选 `{...}` 都算），返回停下的位置。
 * 用来整条吞掉「只影响真实排版」的声明（`\usepackage`、`\setlength`…）：
 * 参数读不全时**退回原位**，宁可把这几个字排进正文，也不要吞掉后面的正文。
 */
export function skipGroups(src: string, from: number, count: number): number {
  let i = from
  for (let n = 0; n < count; n++) {
    const j = skipWhitespace(src, i)
    const group = readOptionalGroup(src, j) ?? readGroup(src, j)
    if (!group) return i
    i = group.end
  }
  return i
}

/**
 * `\begin{name}` 之后找配对的 `\end{name}`：同名环境可以嵌套，按层数配对。
 * 找不到（源码写坏了）返回 -1，调用方按普通段落兜底。
 */
export function findEnvEnd(src: string, name: string, from: number): number {
  const openTag = '\\begin{' + name + '}'
  const closeTag = '\\end{' + name + '}'
  let depth = 1
  let i = from
  while (i < src.length) {
    const nextOpen = src.indexOf(openTag, i)
    const nextClose = src.indexOf(closeTag, i)
    if (nextClose === -1) return -1
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth++
      i = nextOpen + openTag.length
      continue
    }
    depth--
    if (depth === 0) return nextClose
    i = nextClose + closeTag.length
  }
  return -1
}

/**
 * 去掉 `%` 注释。`\%` 是正文里的百分号，`\\%` 是「换行 + 注释」，两种都按 LaTeX 的
 * 语义处理：反斜杠后面的那个字符永远不开始注释。
 *
 * 必须在 verbatim 已经换成占位符之后调用——代码块里的 `%` 是字面量。
 */
export function stripComments(src: string): string {
  let out = ''
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '\\' && i + 1 < src.length) {
      out += c + src[i + 1]
      i += 2
      continue
    }
    if (c === '%') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    out += c
    i++
  }
  return out
}

/** 正文转义：渲染管线里所有作者原文都必须先过这一道 */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
