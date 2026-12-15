/**
 * Global state for the quote block host (QuoteBlockHost).
 *
 * Responsibility: maintain the single global host instance (injected by LearnWorkspace etc.),
 * providing registration (setQuoteBlockHost), reading (quoteBlockHost), and subscription
 * (subscribeQuoteBlockHost), so the hydrate module can read file content and open files once the
 * host is ready.
 */
import type { QuoteBlockHost } from './types'

let currentQuoteHost: QuoteBlockHost | null = null
const quoteHostListeners = new Set<() => void>()

export function setQuoteBlockHost(host: QuoteBlockHost | null): void {
  if (currentQuoteHost === host) return
  currentQuoteHost = host
  for (const cb of quoteHostListeners) {
    try {
      cb()
    } catch (err) {
      console.warn('[quoteBlock] host listener error', err)
    }
  }
}

export function quoteBlockHost(): QuoteBlockHost | null {
  return currentQuoteHost
}

export function subscribeQuoteBlockHost(cb: () => void): () => void {
  quoteHostListeners.add(cb)
  return () => {
    quoteHostListeners.delete(cb)
  }
}
