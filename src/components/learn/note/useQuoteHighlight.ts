/**
 * This file owns wiring up the 'quote highlight' registration: clicking a selection in a chat
 * bubble flashes the matching text back in the document (see lib/quoteFocus). The registered body
 * is this one, so it must be re-registered whenever the body changes.
 */
import { useEffect, type RefObject } from 'react'
import { flashQuote, setQuoteFocusHandler } from '../../../lib/quoteFocus'

/** What flashes is text in the body root node; locating relies on the source content (the range comes over from the quote). */
export function useQuoteHighlight({
  bodyRef,
  content,
  html,
}: {
  bodyRef: RefObject<HTMLDivElement | null>
  content: string
  html: string
}) {
  // Register quote highlight: clicking a selection in a chat bubble flashes the matching text back in the document.
  // Depends on html; re-register after re-render (DOM updated) to get the latest body.
  useEffect(() => {
    setQuoteFocusHandler((q) => {
      const body = bodyRef.current
      if (body) flashQuote(body, content, q)
    })
    return () => setQuoteFocusHandler(null)
    // content and html share a source (html is rendered from it): source-range lookup needs it.
  }, [html, content, bodyRef])
}
