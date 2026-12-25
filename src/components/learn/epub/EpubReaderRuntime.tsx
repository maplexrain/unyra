/*
 * Built-in EPUB reader: ePub.js handles unpacking, chapter XHTML rendering, and paging.
 *
 * The page mounts only on first activation; switching away keeps the rendition, so returning
 * to the tab does not re-unpack. Scripts bundled in the EPUB never run (allowScriptedContent:
 * false) — the reader only needs the laid-out body, not any scripts the ebook may carry.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import ePub, { type Book, type NavItem, type Rendition } from 'epubjs'
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ListTree,
  Loader2,
  Minus,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  TriangleAlert as FileWarning,
} from 'lucide-react'
import { t } from '../../../i18n'
import type { Annotation } from '../../../learn/types'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import { excerptAround } from '../../../lib/contentSurface'
import { useLocalBrowseStore } from '../browse/useLocalBrowseStore'
import { IframeBrowseSurface } from '../browse/IframeBrowseSurface'

export interface EpubReaderRuntimeProps {
  bytes: Uint8Array
  title: string
  path: string
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  onUpdateNode?: (patch: { annotations?: Annotation[] }) => void
  onToast?: (message: string) => void
}

interface TocRow {
  item: NavItem
  depth: number
}

function flattenToc(items: NavItem[], depth = 0): TocRow[] {
  const rows: TocRow[] = []
  for (const item of items) {
    rows.push({ item, depth })
    if (item.subitems?.length) rows.push(...flattenToc(item.subitems, depth + 1))
  }
  return rows
}

export default function EpubReaderRuntime({
  bytes,
  title,
  path,
  fileNodeId,
  nodeAnnotations,
  onUpdateNode,
  onToast,
}: EpubReaderRuntimeProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const renditionRef = useRef<Rendition | null>(null)
  const bookRef = useRef<Book | null>(null)
  const fontSizeRef = useRef(18)
  const scanFramesRef = useRef<() => void>(() => {})
  const [frames, setFrames] = useState<Array<{ iframe: HTMLIFrameElement; scope: string }>>([])
  const { annotations, store } = useLocalBrowseStore({ path, fileNodeId, nodeAnnotations, onUpdateNode })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [bookTitle, setBookTitle] = useState(title)
  const [toc, setToc] = useState<NavItem[]>([])
  const [tocOpen, setTocOpen] = useState(true)
  const [atStart, setAtStart] = useState(true)
  const [atEnd, setAtEnd] = useState(false)
  const [progress, setProgress] = useState(0)
  const [sectionNo, setSectionNo] = useState(1)
  const [sectionTotal, setSectionTotal] = useState(0)
  const [fontSize, setFontSize] = useState(18)
  const [currentHref, setCurrentHref] = useState('')

  /** Every rendered chapter is an iframe; discover them and label each by its spine index so
   *  annotations from one chapter never try to match another chapter's text stream. */
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let raf = 0
    const scan = () => {
      const nextIframes = Array.from(host.querySelectorAll('iframe'))
      const contentsRaw = renditionRef.current?.getContents?.() as unknown
      const contents: Array<{ document?: Document; sectionIndex?: number }> = Array.isArray(contentsRaw)
        ? (contentsRaw as Array<{ document?: Document; sectionIndex?: number }>)
        : contentsRaw
          ? [contentsRaw as { document?: Document; sectionIndex?: number }]
          : []
      const next = nextIframes.map((iframe) => {
        let scope = 'epub'
        try {
          const doc = iframe.contentDocument
          const hit = contents.find((c) => c?.document === doc)
          if (hit && typeof hit.sectionIndex === 'number') scope = `epub:${hit.sectionIndex}`
        } catch {
          // Frame not ready yet; load/rescan will relabel it
        }
        return { iframe, scope }
      })
      setFrames((prev) => {
        if (
          prev.length === next.length &&
          prev.every((p, i) => p.iframe === next[i]!.iframe && p.scope === next[i]!.scope)
        ) {
          return prev
        }
        return next
      })
    }
    const schedule = () => {
      if (raf) cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        raf = 0
        scan()
      })
    }
    scanFramesRef.current = schedule
    const observer = new MutationObserver(schedule)
    observer.observe(host, { childList: true, subtree: true })
    schedule()
    return () => {
      if (raf) cancelAnimationFrame(raf)
      observer.disconnect()
      scanFramesRef.current = () => {}
    }
  }, [])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let book: Book | null = null
    let rendition: Rendition | null = null

    const init = async (): Promise<void> => {
      setLoading(true)
      setError(null)
      try {
        // epubjs's d.ts only admits string/BookOptions, while the runtime constructor supports ArrayBuffer;
        // here we slice an ArrayBuffer from these bytes explicitly; a Uint8Array cannot be passed directly (it would be treated as options).
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        book = ePub(buffer as unknown as Record<string, never>)
        bookRef.current = book
        await book.ready
        if (disposed) return

        const metadata = await book.loaded.metadata
        if (!disposed && metadata?.title) setBookTitle(metadata.title)

        const navigation = await book.loaded.navigation
        if (!disposed) setToc(navigation.toc ?? [])

        const width = Math.max(320, host.clientWidth)
        const height = Math.max(240, host.clientHeight)
        rendition = book.renderTo(host, {
          width,
          height,
          flow: 'paginated',
          spread: 'auto',
          minSpreadWidth: 900,
          allowScriptedContent: false,
        })
        renditionRef.current = rendition

        rendition.themes.default({
          body: {
            color: '#2b251e',
            background: '#fbf8f1',
            'font-family': '"Noto Serif SC", "Songti SC", "STSong", serif',
            'line-height': '1.9',
            padding: '0 5%',
            'box-sizing': 'border-box',
          },
          p: { 'text-indent': '2em', margin: '0 0 0.85em' },
          'h1, h2, h3, h4': {
            'font-family': '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
            'line-height': '1.35',
            'text-indent': '0',
          },
          img: { 'max-width': '100%', height: 'auto' },
          a: { color: '#8a3f2c' },
        })
        rendition.themes.fontSize(`${fontSizeRef.current}px`)

        rendition.on('relocated', (location: any) => {
          if (disposed) return
          const start = location?.start ?? {}
          const percentage = typeof start.percentage === 'number' ? start.percentage : 0
          setProgress(Math.max(0, Math.min(1, percentage)))
          setAtStart(Boolean(location?.atStart))
          setAtEnd(Boolean(location?.atEnd))
          setSectionNo(typeof start.index === 'number' ? start.index + 1 : 1)
          setCurrentHref(typeof start.href === 'string' ? start.href : '')
          setTimeout(() => scanFramesRef.current(), 0)
        })
        rendition.on('rendered', () => {
          if (!disposed) setTimeout(() => scanFramesRef.current(), 0)
        })

        rendition.on('keydown', (event: KeyboardEvent) => {
          if (event.defaultPrevented) return
          if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === ' ') {
            event.preventDefault()
            void rendition?.next()
          } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'PageUp') {
            event.preventDefault()
            void rendition?.prev()
          }
        })

        await rendition.display()
        if (disposed) return
        scanFramesRef.current()
        setSectionTotal((book.spine as unknown as { length?: number }).length ?? 0)
        setLoading(false)

        // Page numbers / percentages need the whole book indexed first; large books are a bit slow, so this runs after the first screen.
        void book.locations
          .generate(1600)
          .then(() => {
            if (disposed || !renditionRef.current) return
            const loc = renditionRef.current.currentLocation() as any
            if (loc?.start?.percentage != null) {
              setProgress(Math.max(0, Math.min(1, loc.start.percentage)))
            }
          })
          .catch(() => {
            // Indexing failure does not affect paging; the progress bar falls back to a per-chapter estimate.
          })
      } catch (err) {
        if (disposed) return
        setLoading(false)
        const message = err instanceof Error ? err.message : String(err)
        setError(message || t('This EPUB can\'t be opened'))
      }
    }

    void init()

    const resize = (): void => {
      const r = renditionRef.current
      if (!r || !host) return
      r.resize(Math.max(320, host.clientWidth), Math.max(240, host.clientHeight))
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)

    return () => {
      disposed = true
      observer.disconnect()
      try {
        rendition?.destroy()
      } catch {
        // ignore
      }
      try {
        book?.destroy()
      } catch {
        // ignore
      }
      renditionRef.current = null
      bookRef.current = null
    }
  }, [bytes])

  const goNext = useCallback(() => {
    void renditionRef.current?.next()
  }, [])
  const goPrev = useCallback(() => {
    void renditionRef.current?.prev()
  }, [])
  const jumpTo = useCallback((href: string) => {
    if (!href) return
    void renditionRef.current?.display(href)
  }, [])
  const setFont = useCallback((next: number) => {
    const size = Math.max(14, Math.min(30, next))
    fontSizeRef.current = size
    setFontSize(size)
    renditionRef.current?.themes.fontSize(`${size}px`)
  }, [])

  const tocRows = flattenToc(toc)

  if (error) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <FileWarning size={22} className="text-ink-faint" />
        <p className="text-[13px] text-ink">{t('This EPUB can\'t be opened')}</p>
        <p className="max-w-[420px] text-[11.5px] leading-relaxed text-ink-faint">{error}</p>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#eee9df]">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line/70 bg-card/90 px-2 text-ink-soft backdrop-blur">
        <button
          type="button"
          title={tocOpen ? t('Collapse contents') : t('Expand contents')}
          className="flex h-7 w-7 items-center justify-center rounded text-ink-soft transition hover:bg-line/50 hover:text-ink"
          onClick={() => setTocOpen((v) => !v)}
        >
          {tocOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
        </button>
        <BookOpen size={14} className="ml-0.5 shrink-0 text-seal" />
        <div className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink-strong" title={bookTitle}>
          {bookTitle}
        </div>
        <div className="flex shrink-0 items-center gap-0.5 rounded border border-line/70 px-0.5">
          <button
            type="button"
            title={t('Decrease font size')}
            className="flex h-6 w-6 items-center justify-center rounded text-ink-faint hover:bg-line/40 hover:text-ink"
            onClick={() => setFont(fontSize - 1)}
          >
            <Minus size={12} />
          </button>
          <span className="w-7 text-center text-[10px] tabular-nums text-ink-faint">{fontSize}</span>
          <button
            type="button"
            title={t('Increase font size')}
            className="flex h-6 w-6 items-center justify-center rounded text-ink-faint hover:bg-line/40 hover:text-ink"
            onClick={() => setFont(fontSize + 1)}
          >
            <Plus size={12} />
          </button>
        </div>
        <button
          type="button"
          title={t('Previous page')}
          className="flex h-7 w-7 items-center justify-center rounded text-ink-soft transition hover:bg-line/50 hover:text-ink disabled:opacity-30"
          disabled={atStart}
          onClick={goPrev}
        >
          <ChevronLeft size={15} />
        </button>
        <span className="w-[74px] text-center text-[10.5px] tabular-nums text-ink-faint">
          {sectionTotal ? `${sectionNo} / ${sectionTotal}` : `${Math.round(progress * 100)}%`}
        </span>
        <button
          type="button"
          title={t('Next page')}
          className="flex h-7 w-7 items-center justify-center rounded text-ink-soft transition hover:bg-line/50 hover:text-ink disabled:opacity-30"
          disabled={atEnd}
          onClick={goNext}
        >
          <ChevronRight size={15} />
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1">
        {tocOpen && (
          <aside className="flex w-[230px] shrink-0 flex-col border-r border-line/70 bg-card/80">
            <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-line/60 px-3 text-[10.5px] font-medium text-ink-soft">
              <ListTree size={12} />
              {t('Folder')}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto py-1">
              {tocRows.length ? (
                tocRows.map((row, index) => {
                  const href = row.item.href ?? ''
                  const active = !!href && !!currentHref && (currentHref === href || currentHref.split('#')[0] === href.split('#')[0])
                  return (
                    <button
                      key={row.item.id + ':' + index}
                      type="button"
                      onClick={() => jumpTo(href)}
                      className={
                        'flex w-full items-start gap-1.5 rounded px-2 py-1.5 text-left text-[11px] leading-snug transition ' +
                        (active
                          ? 'bg-seal/10 font-medium text-seal-deep'
                          : 'text-ink-soft hover:bg-line/40 hover:text-ink')
                      }
                      style={{ paddingLeft: 8 + row.depth * 13 }}
                    >
                      <span className="mt-[3px] h-1 w-1 shrink-0 rounded-full bg-current opacity-35" />
                      <span className="min-w-0 flex-1 break-words">{row.item.label || t('Untitled chapter')}</span>
                    </button>
                  )
                })
              ) : (
                <div className="px-3 py-4 text-[11px] leading-relaxed text-ink-faint">
                  {t('This EPUB has no table of contents')}
                </div>
              )}
            </div>
          </aside>
        )}

        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <div ref={hostRef} className="h-full w-full" />
          {frames.map(({ iframe, scope }, index) => {
            // Global marks spread across chapters; local marks stay with the chapter that owns the anchor
            const frameAnnotations = annotations.filter((a) => {
              if (a.global === true) return true
              const anchor = a.anchor
              return anchor?.type !== 'browse' || !anchor.scope || anchor.scope === scope
            })
            const aiContext = (term: string, occurrence = 0): UnderstandTabContext => {
              let bodyText = ''
              try {
                bodyText = iframe.contentDocument?.body?.textContent ?? ''
              } catch {
                bodyText = ''
              }
              return {
                kind: 'doc',
                title: bookTitle,
                detail: currentHref || path,
                surroundings: excerptAround(bodyText, term, occurrence),
              }
            }
            return (
              <IframeBrowseSurface
                key={`${index}:${scope}`}
                iframe={iframe}
                scope={scope}
                kind="epub"
                annotations={frameAnnotations}
                store={store}
                aiContext={aiContext}
                onToast={onToast}
                active={!loading}
              />
            )
          })}
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 bg-card/80 text-[12.5px] text-ink-faint backdrop-blur-sm">
              <Loader2 size={14} className="animate-spin" />
              {t('Opening EPUB…')}
            </div>
          )}
          <div className="pointer-events-none absolute bottom-2 left-1/2 h-1 w-[min(420px,70%)] -translate-x-1/2 overflow-hidden rounded-full bg-ink/10">
            <div
              className="h-full rounded-full bg-seal/55 transition-[width] duration-300"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
