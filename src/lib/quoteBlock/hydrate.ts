/**
 * Quote block DOM mounting and interaction.
 *
 * Responsibility: async hydrate after the placeholder container commits DOM (hydrateQuotes) —
 * file content reading and in-memory cache (fetchQuoteFile / quoteFileCache), merging adjacent
 * quote blocks from the same file (mergeAdjacentQuoteElements / parseSectionsAttr), comment
 * annotation tooltip bubbles (attachCommentTooltips), and binding line-number jump / copy /
 * open events for syntax-highlighted rendering.
 */
import { t } from '../../i18n'
import { decodeAttr, encodeAttr } from '../fenceContext'
import { highlight, type HighlightToken } from '../../syntax/SyntaxHighlighter'
import { quoteBlockHost, subscribeQuoteBlockHost } from './host'
import { detectLanguageFromPath, renderQuotedLines } from './render'
import { formatSectionsBadge, type QuoteBlockHost, type QuoteMappingRule, type QuoteSection } from './types'

/** Cache file contents in memory to avoid repeated disk reads */
const quoteFileCache = new Map<string, { content: string | null; at: number }>()
const inFlightFileReads = new Map<string, Promise<string | null>>()
const CACHE_TTL_MS = 10_000

async function fetchQuoteFile(host: QuoteBlockHost, filePath: string): Promise<string | null> {
  const now = Date.now()
  const cached = quoteFileCache.get(filePath)
  if (cached && now - cached.at < CACHE_TTL_MS) {
    return cached.content
  }

  const existing = inFlightFileReads.get(filePath)
  if (existing) return existing

  const req = (async () => {
    try {
      const content = await host.readFile(filePath)
      quoteFileCache.set(filePath, { content, at: Date.now() })
      return content
    } catch (err) {
      console.warn('[quoteBlock] readFile error', filePath, err)
      quoteFileCache.set(filePath, { content: null, at: Date.now() })
      return null
    } finally {
      inFlightFileReads.delete(filePath)
    }
  })()

  inFlightFileReads.set(filePath, req)
  return req
}

/** Parse all referenced ranges (sections) from a DOM item */
function parseSectionsAttr(item: HTMLElement): QuoteSection[] {
  try {
    const rawSec = item.getAttribute('data-sections') ?? item.dataset.sections
    if (rawSec) {
      const parsed = JSON.parse(decodeAttr(rawSec))
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as QuoteSection[]
      }
    }
  } catch {}

  const startLine = parseInt(item.dataset.start ?? '1', 10)
  const endLine = parseInt(item.dataset.end ?? '1', 10)
  let rules: QuoteMappingRule[] = []
  try {
    const rawRules = item.getAttribute('data-rules') ?? item.dataset.rules ?? '[]'
    rules = JSON.parse(decodeAttr(rawRules)) as QuoteMappingRule[]
  } catch {
    rules = []
  }
  return [{ startLine, endLine, rules }]
}

/** Merge adjacent quote blocks in the DOM that reference the same file */
function mergeAdjacentQuoteElements(root: HTMLElement): void {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('.moji-quote-block'))
  for (let i = 0; i < blocks.length; i++) {
    const curBlock = blocks[i]
    if (!curBlock.isConnected) continue

    let nextNode = curBlock.nextSibling
    while (nextNode && nextNode.nodeType === Node.TEXT_NODE && !nextNode.textContent?.trim()) {
      nextNode = nextNode.nextSibling
    }

    if (nextNode && nextNode.nodeType === Node.ELEMENT_NODE) {
      const nextEl = nextNode as HTMLElement
      if (nextEl.classList.contains('moji-quote-block')) {
        const curItems = Array.from(curBlock.querySelectorAll<HTMLElement>('.moji-quote-item'))
        const nextItems = Array.from(nextEl.querySelectorAll<HTMLElement>('.moji-quote-item'))
        if (curItems.length > 0 && nextItems.length > 0) {
          const lastCurItem = curItems[curItems.length - 1]
          const firstNextItem = nextItems[0]

          const file1 = lastCurItem.getAttribute('data-file')
          const file2 = firstNextItem.getAttribute('data-file')

          if (file1 && file1 === file2) {
            const sec1 = parseSectionsAttr(lastCurItem)
            const sec2 = parseSectionsAttr(firstNextItem)
            const mergedSecs = [...sec1, ...sec2]

            lastCurItem.setAttribute('data-sections', encodeAttr(JSON.stringify(mergedSecs)))
            const badgeEl = lastCurItem.querySelector('.moji-quote-badge')
            if (badgeEl) {
              badgeEl.textContent = formatSectionsBadge(mergedSecs)
            }

            firstNextItem.remove()

            // Move all remaining child nodes of nextEl (if any) into curBlock
            const remaining = Array.from(nextEl.children)
            for (const child of remaining) {
              curBlock.appendChild(child)
            }
            nextEl.remove()

            // Re-check the merged current block
            i--
          }
        }
      }
    }
  }
}

let activeQuoteTip: HTMLElement | null = null

function removeActiveQuoteTip(): void {
  if (activeQuoteTip) {
    activeQuoteTip.remove()
    activeQuoteTip = null
  }
}

/** Bind hover tooltip bubbles to all text marked with a comment annotation */
function attachCommentTooltips(container: HTMLElement): void {
  const commentEls = container.querySelectorAll<HTMLElement>('.moji-quote-comment')
  for (const el of commentEls) {
    const comment = el.dataset.comment || el.getAttribute('title') || ''
    if (!comment) continue

    el.addEventListener('mouseenter', () => {
      removeActiveQuoteTip()
      el.removeAttribute('title')

      const tip = document.createElement('div')
      tip.className =
        'moji-quote-tip fixed z-50 max-w-xs px-2.5 py-1.5 text-xs text-ink bg-card border border-line-strong/80 shadow-lg rounded-none pointer-events-none select-none transition-opacity duration-150'
      tip.textContent = comment

      document.body.appendChild(tip)
      activeQuoteTip = tip

      const rect = el.getBoundingClientRect()
      const tipRect = tip.getBoundingClientRect()

      let left = rect.left + rect.width / 2 - tipRect.width / 2
      const vw = typeof window !== 'undefined' ? (window.innerWidth || 1024) : 1024
      left = Math.max(8, Math.min(left, vw - tipRect.width - 8))

      let top = rect.top - tipRect.height - 6
      if (top < 8) {
        top = rect.bottom + 6
      }

      tip.style.left = `${Math.round(left)}px`
      tip.style.top = `${Math.round(top)}px`
    })

    el.addEventListener('mouseleave', () => {
      el.setAttribute('title', comment)
      removeActiveQuoteTip()
    })
  }
}

/**
 * Mount source quotes and interaction events asynchronously after DOM commit.
 */
export function hydrateQuotes(root: HTMLElement): () => void {
  let unsub: (() => void) | null = null

  // 1. Merge adjacent quote blocks referencing the same file
  mergeAdjacentQuoteElements(root)

  const run = () => {
    const items = root.querySelectorAll<HTMLElement>('.moji-quote-item:not([data-hydrated="true"])')
    if (!items.length) return

    const host = quoteBlockHost()
    if (!host) {
      if (!unsub) {
        unsub = subscribeQuoteBlockHost(() => {
          run()
        })
      }
      return
    }

    if (unsub) {
      unsub()
      unsub = null
    }

    for (const item of items) {
      if (item.dataset.hydrated === 'true') continue

      const rawFile = item.getAttribute('data-file') ?? item.dataset.file ?? ''
      let filePath = decodeAttr(rawFile)
      try {
        if (filePath.includes('%')) {
          filePath = decodeURIComponent(filePath)
        }
      } catch {}

      const sections = parseSectionsAttr(item)
      const firstStart = sections[0]?.startLine ?? 1
      const lastEnd = sections[sections.length - 1]?.endLine ?? firstStart

      const bodyEl = item.querySelector<HTMLElement>('.moji-quote-body')
      const pathBtn = item.querySelector<HTMLElement>('.moji-quote-path')
      const openBtn = item.querySelector<HTMLElement>('.moji-quote-open')
      const copyBtn = item.querySelector<HTMLElement>('.moji-quote-copy')

      const handleOpen = () => {
        if (host.onOpenFile) {
          host.onOpenFile(filePath, firstStart, lastEnd)
        }
      }

      if (pathBtn) pathBtn.onclick = handleOpen
      if (openBtn) openBtn.onclick = handleOpen

      void fetchQuoteFile(host, filePath).then(async (content) => {
        item.dataset.hydrated = 'true'
        if (!bodyEl) return

        if (content === null || content === undefined) {
          const displayFailedPath = filePath || 'Unknown path'
          bodyEl.innerHTML =
            `<div class="flex items-start gap-2 text-xs text-ink-faint rounded-none whitespace-pre-wrap break-words break-all">` +
            `<svg class="w-4 h-4 text-ink-faint shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">` +
            `<circle cx="12" cy="12" r="10" stroke-width="1.5"/>` +
            `<path stroke-width="1.5" d="m15 9-6 6m0-6 6 6"/>` +
            `</svg>` +
            `<span>${t('Cannot read referenced source file ({0})', displayFailedPath)}</span>` +
            `</div>`
          return
        }

        // Code syntax highlighting (language sniffed from the file extension)
        let tokenLines: HighlightToken[][] | undefined = undefined
        const langId = detectLanguageFromPath(filePath)
        if (langId) {
          try {
            const highlighted = await highlight(content, langId)
            if (!highlighted.plain && highlighted.lines.length > 0) {
              tokenLines = highlighted.lines
            }
          } catch (err) {
            console.warn('[quoteBlock] highlight error', err)
          }
        }

        // Render lines and rules for each referenced range separately
        const renderedSections: Array<{
          startLine: number
          endLine: number
          lines: Array<{ lineNum: number; html: string; raw: string }>
        }> = []

        for (const sec of sections) {
          const lines = renderQuotedLines(content, sec.startLine, sec.endLine, sec.rules, tokenLines)
          if (lines.length > 0) {
            renderedSections.push({
              startLine: sec.startLine,
              endLine: sec.endLine,
              lines,
            })
          }
        }

        if (!renderedSections.length) {
          bodyEl.innerHTML =
            `<div class="text-xs text-ink-faint rounded-none">` +
            `<span>${t('No content in the specified line range (file has {0} lines)', content.split(/\r?\n/).length)}</span>` +
            `</div>`
          return
        }

        let linesHtml = ''
        const rawLinesText: string[] = []

        for (let sIdx = 0; sIdx < renderedSections.length; sIdx++) {
          const sec = renderedSections[sIdx]

          // Show a compact, minimal jump indicator when adjacent line numbers are not consecutive
          if (sIdx > 0) {
            const prevSec = renderedSections[sIdx - 1]
            if (sec.startLine > prevSec.endLine + 1) {
              linesHtml +=
                `<div class="moji-quote-gap flex items-center gap-2 my-1 text-[10px] text-ink-faint/40 select-none">` +
                `<span class="min-w-[2.25rem] text-right pr-2 mr-2.5">···</span>` +
                `<span class="h-px bg-line/30 flex-1"></span>` +
                `</div>`
            }
          }

          for (const line of sec.lines) {
            rawLinesText.push(line.raw)
            linesHtml +=
              `<div class="moji-quote-line flex items-start hover:bg-surface/50 transition-colors rounded-none">` +
              `<button type="button" class="moji-quote-line-no select-none text-right font-sans tabular-nums text-[11px] text-ink-faint/60 hover:text-seal hover:bg-seal/10 min-w-[2.25rem] pr-2 mr-2.5 border-r border-line/40 shrink-0 rounded-none pt-0.5 cursor-pointer transition-colors" title="${t('Jump to line {0}', line.lineNum)}" data-line="${line.lineNum}">` +
              `${line.lineNum}` +
              `</button>` +
              `<span class="moji-quote-line-code font-sans text-xs text-ink whitespace-pre-wrap break-words break-all min-w-0 flex-1 rounded-none leading-5">${line.html}</span>` +
              `</div>`
          }
        }

        bodyEl.innerHTML = `<div class="moji-quote-code select-text rounded-none leading-5">${linesHtml}</div>`

        // Bind line-number clicks to jump straight to the source line
        const lineButtons = bodyEl.querySelectorAll<HTMLButtonElement>('.moji-quote-line-no')
        for (const btn of lineButtons) {
          btn.onclick = (e) => {
            e.stopPropagation()
            const lineNo = parseInt(btn.dataset.line ?? '1', 10)
            if (host.onOpenFile) {
              host.onOpenFile(filePath, lineNo, lineNo)
            }
          }
        }

        // Mount the comment annotation hover tooltip bubbles
        attachCommentTooltips(bodyEl)

        if (copyBtn) {
          copyBtn.onclick = () => {
            const textToCopy = rawLinesText.join('\n')
            void navigator.clipboard.writeText(textToCopy).then(() => {
              const prev = copyBtn.textContent
              copyBtn.textContent = t('Copied')
              setTimeout(() => {
                copyBtn.textContent = prev
              }, 1500)
            })
          }
        }
      })
    }
  }

  run()

  return () => {
    removeActiveQuoteTip()
    if (unsub) {
      unsub()
      unsub = null
    }
  }
}
