/**
 * Two-pane live preview: highlight the preview element corresponding to the cursor position and
 * follow it on scroll.
 */

export interface SourceLineInfo {
  lineNumber: number
  lineText: string
  totalLines: number
}

const ACTIVE_CLASS = 'split-preview-active-element'

/** Strip Markdown and Typst markup characters from a source line, extracting plain text for exact matching */
export function cleanSourceLine(text: string): string {
  return text
    // Remove Typst macro calls such as #text(...)[...], #align(...), #table(...), etc.
    .replace(/#\w+(?:\([^)]*\))?\[?/g, '')
    // Remove Markdown links and images [alt](url) -> alt
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    // Remove Markdown bold / italic / strikethrough / inline-code symbols
    .replace(/[*_~`]{1,3}/g, '')
    // Remove leading list markers, headings, quotes, task boxes, and ordinals
    .replace(/^[\s>#*+-]+(?:\d+\.)?\s*(?:\[[ xX]\]\s*)?/, '')
    // Remove HTML tags
    .replace(/<[^>]+>/g, '')
    // Remove trailing possibly redundant closing symbols and punctuation
    .replace(/[\]})#\s]+$/, '')
    .trim()
}

/**
 * Match inside the preview container and highlight the preview DOM element corresponding to
 * the cursor's current line.
 */
export function highlightPreviewElement(
  container: HTMLElement | null,
  ratio: number,
  lineInfo?: SourceLineInfo,
): HTMLElement | null {
  if (!container) return null

  // 1. Find all possible block-level content elements
  const rawCandidates = Array.from(
    container.querySelectorAll<HTMLElement>(
      '.note-preview p, .note-preview h1, .note-preview h2, .note-preview h3, .note-preview h4, .note-preview h5, .note-preview h6, .note-preview li, .note-preview pre, .note-preview table, .note-preview tr, .note-preview > *',
    ),
  ).filter((el) => {
    // Filter out invisible or too-small wrapper nodes
    return el.offsetHeight > 0 && (el.textContent?.trim().length ?? 0) > 0
  })

  if (rawCandidates.length === 0) return null

  // Key: remove non-leaf parent containers (e.g. ul/ol wrapping li, blockquote/div wrapping p), preferring to locate the specific paragraph / item
  const candidates = rawCandidates.filter((el) => {
    const isBigContainer = ['UL', 'OL', 'BLOCKQUOTE', 'DIV', 'SECTION'].includes(el.tagName)
    if (isBigContainer) {
      const hasChildCandidate = rawCandidates.some((other) => other !== el && el.contains(other))
      if (hasChildCandidate) return false
    }
    return true
  })

  if (candidates.length === 0) return null

  let matched: HTMLElement | null = null
  const lineText = lineInfo?.lineText?.trim() ?? ''
  const cleanText = cleanSourceLine(lineText)

  // 2. If the current line has real text content, prefer text matching
  if (cleanText.length >= 2) {
    const isHeading = /^#{1,6}\s|^\s*={1,6}\s/.test(lineText)
    const isList = /^[*+-]|\d+\.\s/.test(lineText)
    const isQuote = /^>\s/.test(lineText)
    // Take the first 28 characters as the core search feature (to avoid mismatch from trailing punctuation or layout differences)
    const searchSnippet = cleanText.length > 28 ? cleanText.slice(0, 28) : cleanText

    if (isHeading) {
      matched =
        candidates.find(
          (el) =>
            /^H[1-6]$/i.test(el.tagName) &&
            (el.textContent?.includes(searchSnippet) || searchSnippet.includes(el.textContent?.trim() ?? '')),
        ) ?? null
    } else if (isList) {
      matched =
        candidates.find(
          (el) => el.tagName === 'LI' && (el.textContent?.includes(searchSnippet) || searchSnippet.includes(el.textContent?.trim() ?? '')),
        ) ?? null
    } else if (isQuote) {
      matched =
        candidates.find(
          (el) =>
            (el.tagName === 'BLOCKQUOTE' || el.closest('blockquote')) &&
            el.textContent?.includes(searchSnippet),
        ) ?? null
    }

    if (!matched) {
      // Search all candidate elements for the one containing this text
      const textMatches = candidates.filter((el) => el.textContent?.includes(searchSnippet))
      if (textMatches.length === 1) {
        matched = textMatches[0]
      } else if (textMatches.length > 1) {
        // On multiple hits, pick the one closest to the cursor's ratio by vertical relative position
        const scrollH = container.scrollHeight || 1
        matched = textMatches.reduce((closest, cur) => {
          const curDiff = Math.abs(cur.offsetTop / scrollH - ratio)
          const closestDiff = Math.abs(closest.offsetTop / scrollH - ratio)
          return curDiff < closestDiff ? cur : closest
        })
      }
    }
  }

  // 3. If text does not match directly (e.g. blank line, formula, compound code), locate the nearest paragraph element by paragraph index and height ratio
  if (!matched) {
    const expectedIdx = Math.max(0, Math.min(candidates.length - 1, Math.round(ratio * (candidates.length - 1))))
    matched = candidates[expectedIdx] ?? candidates[0]
  }

  // 4. Update the highlight class
  const prevActive = container.querySelectorAll(`.${ACTIVE_CLASS}`)
  if (matched && matched.classList.contains(ACTIVE_CLASS) && prevActive.length === 1) {
    return matched
  }

  prevActive.forEach((el) => el.classList.remove(ACTIVE_CLASS))

  if (matched) {
    matched.classList.add(ACTIVE_CLASS)

    // Smooth viewport guard: make sure the highlighted element is inside the visible area
    const cRect = container.getBoundingClientRect()
    const mRect = matched.getBoundingClientRect()
    const PADDING = 36
    if (mRect.top < cRect.top + PADDING) {
      container.scrollTop -= cRect.top + PADDING - mRect.top
    } else if (mRect.bottom > cRect.bottom - PADDING) {
      container.scrollTop += mRect.bottom - (cRect.bottom - PADDING)
    }
  }

  return matched
}
