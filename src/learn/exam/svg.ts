/**
 * Sanitization of exam paper illustrations (pure functions in the exam domain, with unit tests).
 *
 * The image field in a question is SVG source written by the model, rendered via
 * dangerouslySetInnerHTML — it is a 'drawn question surface', not trusted HTML: scripts, event
 * attributes, foreignObject (which can wrap arbitrary HTML), javascript: and external hrefs must
 * all be stripped before persistence. Regex sanitization is enough for what we need to block:
 * injection in SVG has only these paths, and the source is a small freshly written drawing, not
 * an arbitrary web page.
 */

/** Length cap for one illustration: past it, it is basically not 'one question's picture' but a model run amok */
const MAX_CHARS = 200_000

/** Extract the first <svg>…</svg> from arbitrary text; the model loves wrapping the drawing in a ``` fence or explanatory text */
function extractSvg(raw: string): string | null {
  const start = raw.search(/<svg[\s>]/i)
  if (start < 0) return null
  const end = raw.toLowerCase().lastIndexOf('</svg>')
  if (end <= start) return null
  return raw.slice(start, end + 6)
}

/**
 * Sanitize one illustration. Invalid (no svg root, too long) returns null — the caller uses it to
 * tell the model 'what it should have written', instead of dropping it silently.
 */
export function sanitizeExamSvg(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const svg = extractSvg(raw)
  if (!svg || svg.length > MAX_CHARS) return null
  return svg
    // Elements that can execute code or bring arbitrary HTML into the page, cut off along with their content
    .replace(/<(script|foreignObject|iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|foreignObject|iframe|object|embed)\b[^>]*>/gi, '')
    // Event attributes (onload= and the like, quoted or not)
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Links keep only in-page references (#id) and image data URLs; javascript: and external links cannot get in here
    .replace(/\s(xlink:)?href\s*=\s*("(?!#|data:image\/)[^"]*"|'(?!#|data:image\/)[^']*'|[^\s>]+)/gi, '')
    .trim()
}
