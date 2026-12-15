/**
 * Text compression on the canvas card face (pure function, not persisted).
 *
 * The derived layer only flattens the store's body into one or two lines that let you recognize
 * at a glance which piece it is; the full body always lives in the document, and the card
 * summary carries no reading responsibility.
 */

/** Flatten to one line and truncate (default 46 chars) */
export function clip(text: string, max = 46): string {
  const s = text.replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max)}…` : s
}

/** Compress common LaTeX delimiters / commands into plain text suitable for small-font preview (does not change body data) */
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

/** Flatten Markdown / HTML body into one plain-text paragraph that fits two card lines */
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

/** Body summary: flatten first, then truncate (when the flattened result is empty, fall back to crude truncation so the card line is never left blank) */
export function bodyExcerpt(body: string, max = 120): string {
  const flat = plainText(body)
  return flat ? flat.slice(0, max) : body.replace(/\s+/g, ' ').slice(0, max)
}
