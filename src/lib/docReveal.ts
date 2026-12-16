/**
 * One-time request for 'locate source': the selected text in the preview must be **selected** after
 * switching to source view.
 *
 * Why it goes through a module-level slot: switching views is **swapping components** — the preview
 * (NodeNote / LocalDoc) unmounts and SourceEditor mounts; there is no parent-child chain between them
 * to hand over 'which segment to select', and the request follows a 'put down first, take away later'
 * timing (setTabView first, then the editor mounts). So: call `requestSourceReveal(key, …)` before
 * switching, and on editor mount take it with the same key via `takeSourceReveal`.
 *
 * The key is the **document's identity** (node + document type + note name, or the absolute path of a
 * local file), not the tab id: the same document may be open in two cells or two tabs; whichever mounts
 * first takes it, and the landing point is the same source segment either way.
 *
 * A timestamp is attached because the slot is global: before taking it away the user may have clicked
 * the 'source' button themselves — that switch has nothing to do with this request, and it should not
 * suddenly jump to select text chosen minutes ago. Once past its expiry it counts as absent.
 */

/** One locate request: a character range in the source */
export interface SourceReveal {
  start: number
  end: number
  /** Moment the request was put down (see the 'timestamp' section at the file head) */
  at: number
}

/** Request expiry: right-click to editor mount is usually one frame; give ample margin but not enough to survive the next manual switch */
const REVEAL_TTL_MS = 4000

let pending: { key: string; reveal: SourceReveal } | null = null
const revealListeners = new Set<(key: string, reveal: SourceReveal) => void>()

/** Subscribe to locate-request broadcasts (for a mounted SourceEditor or LocalDoc to jump in real time) */
export function subscribeSourceReveal(cb: (key: string, reveal: SourceReveal) => void): () => void {
  revealListeners.add(cb)
  return () => {
    revealListeners.delete(cb)
  }
}

/** Identity key for a node document (teaching doc and each note count separately) */
export function nodeRevealKey(nodeId: string, kind: string, note?: string): string {
  return 'node:' + nodeId + ':' + kind + ':' + (note ?? '')
}

/** Identity key for a local file */
export function localRevealKey(path: string): string {
  return 'local:' + path
}

/** Put down one request (before switching views, or for a real-time locate call) */
export function requestSourceReveal(key: string, start: number, end: number): void {
  const reveal = { start, end, at: Date.now() }
  pending = { key, reveal }
  for (const cb of revealListeners) {
    try {
      cb(key, reveal)
    } catch (err) {
      console.warn('[docReveal] listener error', err)
    }
  }
}

/**
 * Convert a 1-based line-number range to character offsets [start, end] in the source text.
 */
export function lineRangeToOffsets(
  content: string,
  startLine: number,
  endLine: number = startLine,
): { start: number; end: number } {
  if (!content) return { start: 0, end: 0 }
  const sLine = Math.max(1, startLine)
  const eLine = Math.max(sLine, endLine)

  let currentLine = 1
  let idx = 0
  let startOffset = 0
  let endOffset = content.length

  const len = content.length
  while (idx <= len && currentLine <= eLine) {
    if (currentLine === sLine && startOffset === 0 && sLine > 1) {
      startOffset = idx
    }
    if (idx === len || content[idx] === '\n') {
      if (currentLine === eLine) {
        endOffset = idx
        break
      }
      currentLine++
    }
    idx++
  }

  if (sLine === 1) startOffset = 0
  return { start: startOffset, end: Math.max(startOffset, endOffset) }
}

/**
 * Take away this request (called when SourceEditor mounts). Key mismatch or expiry both return null —
 * the latter also clears the slot, so an expired request does not linger waiting for the next switch.
 */
export function takeSourceReveal(key: string): SourceReveal | null {
  if (!pending || pending.key !== key) return null
  const reveal = pending.reveal
  pending = null
  return Date.now() - reveal.at <= REVEAL_TTL_MS ? reveal : null
}
