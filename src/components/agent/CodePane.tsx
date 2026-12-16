/**
 * A block of code in a conversation (tool bubble arguments and results).
 *
 * Why not MarkdownView: the body here is **updated in place** — every few milliseconds during
 * streaming output — while MarkdownView rewrites the whole DOM tree whenever content changes
 * (it also runs the annotation, link, plugin pipeline). Going through that whole pass just to
 * show one code snippet is not worth the cost and noise. This block does one thing: put the text
 * in `<code>` and hand it to lib/codeHighlight for coloring (language loaded on demand, results
 * cached, same path as code blocks in the body).
 *
 * Content is owned exclusively by this component: `<code>` has **no children** on the React
 * side; the body is written imperatively (innerHTML is replaced by a pile of spans in the
 * highlighting layer — React would wipe it on the next render if it managed the children).
 */
import { useLayoutEffect, useRef } from 'react'

import { forgetCodeBlock, hydrateCodeBlocks } from '../../lib/codeHighlight'

interface Props {
  /** Code body (excluding comment lines — those are drawn separately by the caller) */
  text: string
  /** Language tag (javascript / json / text…). Anything unrecognized falls back to plain text */
  lang: string
  /** Whether long lines wrap. Code does not wrap (wrapping breaks the hierarchy); explanatory text wraps (a horizontal scrollbar is more annoying) */
  wrap?: boolean
  /** Max height; beyond that it scrolls inside */
  maxH?: string
}

/**
 * Wait this long before coloring (the timer restarts whenever the body changes).
 *
 * The body is written to the DOM immediately (not a character missing); what we wait for is the
 * **color**: tokenizing is synchronous CPU work (vscode-textmate runs line by line, a few
 * milliseconds for a few-dozen-line orchestration), and during streaming the body changes every
 * few milliseconds — tokenizing on every change can eat nearly half the main thread over a few
 * seconds. Color it once it settles; the reader cannot tell the difference.
 */
const HL_DELAY_MS = 160

export default function CodePane({ text, lang, wrap, maxH = 'max-h-56' }: Props) {
  const preRef = useRef<HTMLPreElement | null>(null)
  const codeRef = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    const pre = preRef.current
    const code = codeRef.current
    if (!pre || !code) return
    code.textContent = text
    /*
     * The node is reused by React (when the body changes it only mutates this one property), and the
     * highlighting layer left a 'processed' mark on `<code>` — if not cleared, changing the body
     * would not re-color.
     */
    forgetCodeBlock(code)
    let dispose: (() => void) | null = null
    const timer = window.setTimeout(() => {
      dispose = hydrateCodeBlocks(pre)
    }, HL_DELAY_MS)
    // Cleanup does two things: cancel the coloring that has not fired yet, and invalidate the in-flight one (the body changed again)
    return () => {
      window.clearTimeout(timer)
      dispose?.()
    }
  }, [text, lang])

  return (
    <pre
      ref={preRef}
      className={`${maxH} overflow-auto rounded bg-paper-deep/60 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-ink-soft ${
        wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
      }`}
    >
      <code ref={codeRef} className={'language-' + lang} />
    </pre>
  )
}
