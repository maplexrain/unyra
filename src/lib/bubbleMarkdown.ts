/**
 * Markdown preprocessing for chat bubbles: turn `@role` mentions and bare URLs into
 * Markdown links.
 *
 * Kept as its own module for easy unit testing, and to avoid BubbleRichText exporting
 * both a component and plain functions (which triggers fast-refresh warnings).
 */

/** Prefix for the custom link protocol of @-mentioned roles in bubbles (inside sanitize's moji: allowlist) */
export const MENTION_SCHEME = 'moji:mention/'

/** Escape regex metacharacters: role names may contain `+`, `.`, and the like */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** `@name` → Markdown link; names sorted by length descending so a short name doesn't eat a longer one; a mention requires a space after the name */
function markMentions(text: string, names: string[], labels?: Record<string, string>): string {
  const valid = [...new Set(names.map((n) => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (!valid.length || !text.includes('@')) return text
  const re = new RegExp('@(' + valid.map(escapeRegExp).join('|') + ')(?=[ \\u3000])', 'g')
  return text.replace(re, (_m, name: string) => {
    // `@user` is the system placeholder name: the link target still resolves by the original name; the display switches to the real username.
    const label = labels?.[name]?.trim() || name
    return `[@${label}](${MENTION_SCHEME}${encodeURIComponent(name)})`
  })
}

/**
 * Bare URL → Markdown link. Only handles http(s)://, and avoids URLs already inside
 * Markdown links, so `[text](https://…)` isn't wrapped a second time.
 */
function markBareUrls(text: string): string {
  return text.replace(
    /(^|[\s（【])((?:https?:\/\/)[^\s<>"'）)】]+)(?=$|[\s，。！？、；：）)】])/g,
    (_m, lead: string, url: string) => lead + '[' + url + '](' + url + ')',
  )
}

/** Bubble body → Markdown source (pure function, easy to unit test) */
export function bubbleMarkdownSource(
  text: string,
  names: string[] = [],
  labels?: Record<string, string>,
): string {
  if (!text) return ''
  /*
   * @ and URLs inside code blocks are not converted: those are code, not chat commands.
   * Split fenced/inline code into plain segments and code segments; only process the plain
   * ones.
   */
  const parts = text.split(/(```[\s\S]*?```|`[^`\n]*`)/g)
  return parts
    .map((part, i) => (i % 2 === 1 ? part : markBareUrls(markMentions(part, names, labels))))
    .join('')
}
