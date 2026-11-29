/**
 * 画布卡面上的文字压缩（纯函数，不进数据）。
 *
 * 派生层只负责把 store 里的正文压成「一眼能认出这是哪一篇」的一两行；
 * 完整正文永远在文档里，卡面摘要不承担阅读职责。
 */

/** 压成单行并截断（默认 46 字） */
export function clip(text: string, max = 46): string {
  const s = text.replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max)}…` : s
}

/** 把常见 LaTeX 定界符 / 命令压成适合小字号预览的普通文字（不改变正文数据） */
export function stripLatex(src: string): string {
  const SYMBOL: Record<string, string> = {
    cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓',
    le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
    to: '→', rightarrow: '→', leftarrow: '←', infty: '∞',
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', phi: 'φ', omega: 'ω',
    sum: '∑', int: '∫', partial: '∂', sqrt: '√',
  }
  return src
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\$([^$\n]+?)\$/g, (_m, inner: string) => (/[\\^_=]/.test(inner) ? inner : _m))
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1/$2')
    .replace(/\\(?:mathrm|text|mathbf|mathit|operatorname)\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:left|right|big|Big|bigg|Bigg)\b/g, '')
    .replace(/\\([a-zA-Z]+)/g, (_m, name: string) => SYMBOL[name] ?? name)
    .replace(/\^\{([^{}]*)\}/g, '^$1')
    .replace(/_\{([^{}]*)\}/g, '_$1')
    .replace(/[{}]/g, '')
}

/** 把 Markdown / HTML 正文压成一段能塞进卡片两行的纯文字 */
export function plainText(md: string): string {
  return stripLatex(md)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s{0,3}[-*+]\s+/gm, '')
    .replace(/^\s{0,3}\d+[.)]\s+/gm, '')
    .replace(/^\s*\|?[\s:|-]{6,}\|?\s*$/gm, ' ')
    .replace(/\|/g, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** 正文摘要：先压平再截断（压完为空时退回粗暴截断，不让卡片整行空着） */
export function bodyExcerpt(body: string, max = 120): string {
  const flat = plainText(body)
  return flat ? flat.slice(0, max) : body.replace(/\s+/g, ' ').slice(0, max)
}
