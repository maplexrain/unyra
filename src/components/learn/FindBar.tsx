import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { CaseSensitive, ChevronDown, ChevronUp, Replace, Search, X } from 'lucide-react'
import { replaceAllIn, scanMatches } from '../../lib/findText'
import { visibleDocBody } from '../../lib/docDom'
import { t } from '../../i18n'

/**
 * Find / replace bar in the document area (Ctrl+F find, Ctrl+H replace).
 *
 * Two views use two mechanisms because their editability differs completely:
 *
 * - **Source view**: the body is a textarea. Hit positions are computed by scanning the
 *   string (see lib/findText); the current hit is selected with `setSelectionRange` — a
 *   textarea cannot draw highlight internally, a hard limit, so here it only reports counts,
 *   does not outline each hit, and does not install a fake highlight layer.
 * - **Preview view**: the body is rendered DOM. Hits are colored on Ranges via the **CSS
 *   Custom Highlight API**: **not one DOM node is changed** — inserting <mark> into the body
 *   would disturb render-time annotations (learn / notes) and React reconciliation, and the
 *   next re-render would wipe the inserted nodes. Preview is read-only, so no replace is
 *   offered here (to replace, go to source view, which edits the source and leaves room to
 *   undo).
 *
 * Hit results live in state and are recomputed only in **events and observers** (input, case
 * toggle, body changed, next/previous); effects only do the 'drawing' part. This avoids both
 * 'reading a ref during render' and 'synchronous setState in an effect causing cascading
 * renders'.
 */

interface Props {
  /** The pane the find acts on (document content container): preview body, or the source view textarea */
  boxRef: RefObject<HTMLDivElement | null>
  /** Whether currently in source view (decides whether to scan the textarea or the DOM) */
  source: boolean
  /**
   * The find / replace states are held by the **upper layer** (not duplicated here): Ctrl+F and
   * Ctrl+H can be pressed at any time, and pressing Ctrl+H while the bar is open must still
   * expand the replace row — storing a second copy internally would cause 'the parent says
   * replace but the bar stays on find' inconsistency.
   */
  mode: 'find' | 'replace'
  onModeChange: (mode: 'find' | 'replace') => void
  /** Increment on each shortcut press: pressing Ctrl+F again while the bar is open must move focus back to the find box */
  focusTick: number
  /**
   * Write the edited full text back in source view. Local files have no such callback (their
   * body is not owned by study data); then it is read-only find only — the button is disabled
   * with a reason, rather than clicking with no response.
   */
  onReplace?: (next: string) => void
  onClose: () => void
}

/** Two highlight kinds in preview: all hits one color, the current hit another */
const HL_ALL = 'moji-find'
const HL_ACTIVE = 'moji-find-active'

type HighlightCtor = new (...ranges: Range[]) => unknown

/** Whether this environment supports CSS Custom Highlight (old engines degrade to 'count only, no outline') */
function highlightApi(): { set: (name: string, hl: unknown) => void; del: (name: string) => void } | null {
  const css = CSS as unknown as { highlights?: { set(k: string, v: unknown): void; delete(k: string): void } }
  const H = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight
  if (!css.highlights || !H) return null
  return {
    set: (name, hl) => css.highlights!.set(name, hl),
    del: (name) => css.highlights!.delete(name),
  }
}

/** Hits in the preview body: found one text node at a time (cross-node hits are not handled — rare in Markdown) */
function rangesIn(root: HTMLElement, query: string, caseSensitive: boolean): Range[] {
  const out: Range[] = []
  if (!query) return out
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const el = node.parentElement
      if (!el) return NodeFilter.FILTER_REJECT
      // The outline is a copy of the body (the same title twice would look like a wrong find); overlays and controls should not be searched either
      if (el.closest('aside, .moji-anno-pop, textarea, input, script, style')) return NodeFilter.FILTER_REJECT
      return (node.nodeValue ?? '').trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    },
  })
  let node = walker.nextNode()
  while (node) {
    const text = node.nodeValue ?? ''
    for (const [start, end] of scanMatches(text, query, caseSensitive)) {
      const r = document.createRange()
      r.setStart(node, start)
      r.setEnd(node, end)
      out.push(r)
    }
    node = walker.nextNode()
  }
  return out
}

export default function FindBar({ boxRef, source, mode, onModeChange, focusTick, onReplace, onClose }: Props) {
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [index, setIndex] = useState(0)
  /** Total hit count + Range list in preview view (source view uses only the count) */
  const [hits, setHits] = useState<{ total: number; ranges: Range[] }>({ total: 0, ranges: [] })
  const inputRef = useRef<HTMLInputElement | null>(null)

  const textareaOf = useCallback(
    (): HTMLTextAreaElement | null => boxRef.current?.querySelector('textarea') ?? null,
    [boxRef],
  )

  /** Re-scan. Use the passed query term when provided (needed when the just-typed character is not yet in state) */
  const scan = useCallback(
    (nextQuery = query, nextCase = caseSensitive) => {
      const root = boxRef.current
      if (!root) return
      if (source) {
        const el = textareaOf()
        const total = el ? scanMatches(el.value, nextQuery, nextCase).length : 0
        setHits({ total, ranges: [] })
        return
      }
      // After tabs became persistent, the document area holds several bodies; scan only the visible one (see lib/docDom)
      const ranges = rangesIn(visibleDocBody() ?? root, nextQuery, nextCase)
      setHits({ total: ranges.length, ranges })
    },
    [boxRef, source, query, caseSensitive, textareaOf],
  )

  /**
   * Re-scan when the body changes (mentor writing, streaming output, source edited elsewhere).
   * 300ms debounce: streaming output triggers the MutationObserver every frame.
   */
  useEffect(() => {
    const root = boxRef.current
    if (!root) return
    let timer = 0
    const obs = new MutationObserver(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => scan(), 300)
    })
    obs.observe(root, { childList: true, subtree: true, characterData: true })
    return () => {
      window.clearTimeout(timer)
      obs.disconnect()
    }
  }, [boxRef, scan])

  /* ---------- Draw: side effects only, no setState ---------- */
  useEffect(() => {
    const api = highlightApi()
    if (!api) return
    if (!query || source || !hits.ranges.length) {
      api.del(HL_ALL)
      api.del(HL_ACTIVE)
      return
    }
    const H = (globalThis as unknown as { Highlight: HighlightCtor }).Highlight
    api.set(HL_ALL, new H(...hits.ranges))
    const active = hits.ranges[Math.min(index, hits.ranges.length - 1)]
    if (active) api.set(HL_ACTIVE, new H(active))
    else api.del(HL_ACTIVE)
  }, [query, source, hits, index])

  // Clear highlights on close: they hang on the global registry (CSS.highlights); without cleanup they linger with the whole document
  useEffect(
    () => () => {
      const api = highlightApi()
      api?.del(HL_ALL)
      api?.del(HL_ACTIVE)
    },
    [],
  )

  /** Current hit: select it in source view, scroll it into view in preview view */
  const reveal = useCallback(
    (at: number, nextQuery = query, nextCase = caseSensitive) => {
      if (!nextQuery) return
      const el = textareaOf()
      if (el) {
        const list = scanMatches(el.value, nextQuery, nextCase)
        const hit = list[Math.min(at, list.length - 1)]
        if (!hit) return
        // Focus the textarea before setting the selection: a selection set while blurred is invisible on screen
        el.focus()
        el.setSelectionRange(hit[0], hit[1])
        // Manually scroll it into the visible area: setSelectionRange does not guarantee scrolling, the cursor may be out of view
        const line = el.value.slice(0, hit[0]).split('\n').length - 1
        const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight) || 20
        const y = line * lineHeight
        if (y < el.scrollTop || y > el.scrollTop + el.clientHeight - lineHeight) {
          el.scrollTop = Math.max(0, y - el.clientHeight / 2)
        }
        return
      }
      const active = hits.ranges[Math.min(at, hits.ranges.length - 1)]
      active?.startContainer.parentElement?.scrollIntoView({ block: 'center' })
    },
    [textareaOf, query, caseSensitive, hits],
  )

  // On open (and each shortcut press), focus the find box and select existing content — pressing Ctrl+F repeatedly lets you edit the term directly
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [focusTick])

  const changeQuery = (next: string) => {
    setQuery(next)
    setIndex(0)
    scan(next)
    reveal(0, next)
  }

  const step = (delta: number) => {
    if (hits.total <= 0) return
    const at = (((index + delta) % hits.total) + hits.total) % hits.total
    setIndex(at)
    reveal(at)
  }

  /** Replace the current hit: re-scan after editing (count changes), stay on the same index */
  const replaceOne = () => {
    const el = textareaOf()
    if (!el || !onReplace || !query) return
    const list = scanMatches(el.value, query, caseSensitive)
    const hit = list[Math.min(index, list.length - 1)]
    if (!hit) return
    onReplace(el.value.slice(0, hit[0]) + draft + el.value.slice(hit[1]))
    // Wait until React writes the new body back to the textarea before scanning: what is read right now is still the old value
    window.requestAnimationFrame(() => {
      scan()
      reveal(index)
    })
  }

  const replaceAll = () => {
    const el = textareaOf()
    if (!el || !onReplace || !query) return
    const list = scanMatches(el.value, query, caseSensitive)
    if (!list.length) return
    onReplace(replaceAllIn(el.value, list, draft))
    setIndex(0)
    window.requestAnimationFrame(() => scan(query, caseSensitive))
  }

  const canReplace = !!onReplace && source

  return (
    <div
      /*
              top-14 rather than top-2: the upper-right body slot is taken by the document float
              group (see components/learn/DocFloat); the find bar sits below it, so the two do not
              overlap. In a narrow document column the float group itself does not appear, and the
              little space above does not matter — it shows only for a moment when Ctrl+F is pressed.
            */
      className="no-print moji-in-soft absolute right-3 top-14 z-30 w-[380px] rounded-xl border border-line-strong bg-card/95 p-1.5 shadow-[0_12px_36px_rgba(31,27,23,0.22)] backdrop-blur"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          onClose()
        } else if (e.key === 'Enter') {
          e.preventDefault()
          if (mode === 'replace' && (e.ctrlKey || e.metaKey)) replaceAll()
          else if (mode === 'replace' && e.altKey) replaceOne()
          else step(e.shiftKey ? -1 : 1)
        }
      }}
    >
      <div className="flex items-center gap-1">
        <Search size={13} className="ml-1 shrink-0 text-ink-faint" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => changeQuery(e.target.value)}
          placeholder={source ? t('Find in source') : t('Find in document')}
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent px-1 py-1 text-[12.5px] text-ink outline-none placeholder:text-ink-faint"
        />
        <span className="shrink-0 tabular-nums text-[11px] text-ink-faint">
          {hits.total ? Math.min(index, hits.total - 1) + 1 + '/' + hits.total : query ? t('No matches') : ''}
        </span>
        <button
          type="button"
          title={t('Previous (Shift+Enter)')}
          onClick={() => step(-1)}
          disabled={!hits.total}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-soft transition hover:bg-line/60 hover:text-ink disabled:opacity-30"
        >
          <ChevronUp size={14} />
        </button>
        <button
          type="button"
          title={t('Next (Enter)')}
          onClick={() => step(1)}
          disabled={!hits.total}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-soft transition hover:bg-line/60 hover:text-ink disabled:opacity-30"
        >
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          title={caseSensitive ? t('Match case (on)') : t('Match case')}
          aria-pressed={caseSensitive}
          onClick={() => {
            const next = !caseSensitive
            setCaseSensitive(next)
            setIndex(0)
            scan(query, next)
          }}
          className={
            'flex h-6 w-6 shrink-0 items-center justify-center rounded transition hover:bg-line/60 ' +
            (caseSensitive ? 'bg-seal/10 text-seal-deep' : 'text-ink-soft hover:text-ink')
          }
        >
          <CaseSensitive size={14} />
        </button>
        <button
          type="button"
          title={canReplace ? t('Replace (Ctrl+H)') : t('Replace works in the source view only (preview is read-only)')}
          disabled={!canReplace}
          onClick={() => {
            onModeChange(mode === 'replace' ? 'find' : 'replace')
            // Expanding the replace row squeezes the body height; the hit position stays the same but the visible area changes
            window.requestAnimationFrame(() => reveal(index))
          }}
          className={
            'flex h-6 w-6 shrink-0 items-center justify-center rounded transition hover:bg-line/60 disabled:opacity-30 ' +
            (mode === 'replace' ? 'bg-seal/10 text-seal-deep' : 'text-ink-soft hover:text-ink')
          }
        >
          <Replace size={14} />
        </button>
        <button
          type="button"
          title={t('Close (Esc)')}
          onClick={onClose}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-soft transition hover:bg-line/60 hover:text-ink"
        >
          <X size={14} />
        </button>
      </div>

      {mode === 'replace' && (
        <div className="mt-1 flex items-center gap-1 border-t border-line/70 pt-1">
          <Replace size={13} className="ml-1 shrink-0 text-ink-faint" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('Replace with')}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent px-1 py-1 text-[12.5px] text-ink outline-none placeholder:text-ink-faint"
          />
          <button
            type="button"
            title={t('Replace this one (Alt+Enter)')}
            onClick={replaceOne}
            disabled={!hits.total}
            className="shrink-0 rounded-md px-2 py-1 text-[11.5px] text-ink-soft transition hover:bg-line/60 hover:text-ink disabled:opacity-30"
          >
            {t('Replace')}
          </button>
          <button
            type="button"
            title={t('Replace all (Ctrl+Enter)')}
            onClick={replaceAll}
            disabled={!hits.total}
            className="shrink-0 rounded-md bg-seal/10 px-2 py-1 text-[11.5px] text-seal-deep transition hover:bg-seal/20 disabled:opacity-30"
          >
            {t('All')}
          </button>
        </div>
      )}
    </div>
  )
}
