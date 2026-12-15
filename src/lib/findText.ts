/**
 * Pure logic for finding matches.
 *
 * It lives in its own module (rather than inside FindBar) for two reasons: it's a pure
 * function that can be pinned down in Node (questions like 'does "aa" match once or twice
 * in "aaa" aren't visible to the eye), and component files should export components only
 * (react/only-export-components).
 */

/**
 * Sweep all match locations (half-open interval [start, end)).
 *
 * Non-overlapping: `aa` counts once in `aaa`, not twice. Overlapping matches would stack
 * two highlights on the same text and hide the boundary; editors (vscode, browser find)
 * count it the same way. Case sensitivity is decided by the caller: when insensitive,
 * both sides are lowercased together; the length is unchanged, so indexes still line up.
 */
export function scanMatches(
  text: string,
  query: string,
  caseSensitive: boolean,
): Array<[number, number]> {
  const out: Array<[number, number]> = []
  if (!query) return out
  const hay = caseSensitive ? text : text.toLowerCase()
  const needle = caseSensitive ? query : query.toLowerCase()
  let from = 0
  for (;;) {
    const at = hay.indexOf(needle, from)
    if (at < 0) return out
    out.push([at, at + needle.length])
    from = at + needle.length
  }
}

/** Replace all: build the new body from match locations (unmatched parts are untouched) */
export function replaceAllIn(text: string, hits: Array<[number, number]>, replacement: string): string {
  let out = ''
  let at = 0
  for (const [start, end] of hits) {
    out += text.slice(at, start) + replacement
    at = end
  }
  return out + text.slice(at)
}
