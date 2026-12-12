/**
 * LaTeX 公式 → KaTeX。只做「一层翻译」，不做排版：
 *
 * 1. KaTeX 认的是 LaTeX 数学模式的**子集**，顶层环境里它只认 `aligned` / `gathered` /
 *    `alignedat` / `split`，不认 `align` / `gather` / `multline` / `eqnarray`——
 *    论文里的多行公式几乎全用后者，所以先把环境名换掉，再交给 KaTeX。
 * 2. 编号、引用键（`\label` / `\tag` / `\nonumber`）不是公式的一部分，KaTeX 见到就报错，
 *    进 KaTeX 之前摘掉；编号由 render.ts 自己记。
 * 3. 出错不抛：throwOnError 关掉，真渲染不出来就退成源码，绝不让整篇文档跟着白屏。
 */
import katex from 'katex'
import { KATEX_CHAR_MACROS, markKatexSource } from '../markdown'
import { escapeHtml } from './scanner'

/** 独占一行的公式环境（内容进 KaTeX，外面再包一层居中方块） */
export const DISPLAY_MATH_ENVS = new Set([
  'equation',
  'equation*',
  'align',
  'align*',
  'alignat',
  'alignat*',
  'flalign',
  'flalign*',
  'gather',
  'gather*',
  'multline',
  'multline*',
  'eqnarray',
  'eqnarray*',
  'displaymath',
])

/** 带编号的公式环境（星号版不编号） */
export const NUMBERED_MATH_ENVS = new Set([
  'equation',
  'align',
  'alignat',
  'flalign',
  'gather',
  'multline',
  'eqnarray',
])

/** LaTeX 环境名 → KaTeX 顶层环境名。没列出的原样交给 KaTeX（matrix / cases 它自己认） */
const MATH_ENV_ALIASES: Record<string, string> = {
  align: 'aligned',
  'align*': 'aligned',
  alignat: 'alignedat',
  'alignat*': 'alignedat',
  flalign: 'aligned',
  'flalign*': 'aligned',
  eqnarray: 'aligned',
  'eqnarray*': 'aligned',
  gather: 'gathered',
  'gather*': 'gathered',
  multline: 'gathered',
  'multline*': 'gathered',
}

/** 常用但 KaTeX 不认的宏，换成等价写法 */
const MATH_MACROS: Record<string, string> = {
  ...KATEX_CHAR_MACROS,
  '\\bm': '\\boldsymbol{#1}',
  '\\operatorname*': '\\operatorname*{#1}',
}

export function normalizeMathEnv(tex: string): string {
  return tex.replace(/\\(begin|end)\{([a-zA-Z*]+)\}/g, (whole, kind: string, name: string) => {
    const alias = MATH_ENV_ALIASES[name]
    return alias ? `\\${kind}{${alias}}` : whole
  })
}

/**
 * 摘掉编号相关的命令。`\label` 在进来之前已经由调用方登记过（不然引用拿不到号），
 * 这里只管「别让 KaTeX 看到」。
 */
export function cleanMathSource(tex: string): string {
  return tex
    .replace(/\\label\s*\{[^{}]*\}/g, '')
    .replace(/\\(nonumber|notag|allowdisplaybreaks)(\s*\[\d+\])?/g, '')
    .replace(/\\intertext\s*\{[^{}]*\}/g, '')
    .replace(/\\tag\*?\s*\{[^{}]*\}/g, '')
    .replace(/\\hfill/g, '')
}

/** `\tag{...}` 里的编号：有就用它当公式号，没有返回 null */
export function takeMathTag(tex: string): { body: string; tag: string | null } {
  const m = /\\tag\*?\s*\{([^{}]*)\}/.exec(tex)
  return { body: m ? tex.replace(m[0], '') : tex, tag: m ? m[1].trim() : null }
}

/** 一段数学源码 → KaTeX HTML（inline / display 两种） */
export function renderLatexMath(tex: string, displayMode: boolean): string {
  const clean = normalizeMathEnv(cleanMathSource(tex))
  try {
    return markKatexSource(
      katex.renderToString(clean, {
        displayMode,
        throwOnError: false,
        // 与笔记正文里的公式同一套：strict 关掉（公式里有中文 / emoji 很正常），
        // 字符宏同一份，写坏的公式退成红色源码而不是抛异常
        strict: 'ignore',
        macros: { ...MATH_MACROS },
        // 应用内只产 HTML；MathML 只在导出/超级文档离开应用时按 data-tex 补
        output: 'html',
      }),
      clean,
    )
  } catch {
    return `<code class="latex-math-raw rounded bg-line/40 px-1 py-0.5 font-mono text-[0.92em] text-ink-soft">${escapeHtml(tex.trim())}</code>`
  }
}
