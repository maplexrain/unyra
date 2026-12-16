/**
 * Driver hook for in-document PDF search (PdfDocView only).
 *
 * Three jobs:
 * 1. **Scan in page order**: `page.getTextContent()` per page; the pure `findInPage` computes
 *    hits and rects, and results are pushed to the UI only every 8 pages (or when scan ends) — a
 *    1000-page document does not drag React into a slideshow.
 * 2. **Interruptible**: a new query swaps the token, and the old round exits by itself at the next
 *    page, with no 'clear then restart' race.
 * 3. **Location and count are separate**: during scan you already see 'N found · scanning x/y';
 *    Enter jumps only then, it does not jump ahead for the user — search is a side action, and it
 *    should not drag the page you are reading away.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { findInPage, type PdfQuad, type PdfFindItem } from '../../../learn/pdfFind'

export interface PdfFindPage {
  page: number
  count: number
  quads: PdfQuad[]
}

export interface PdfFindHit {
  page: number
  /** The nth hit within that page (0-based). */
  index: number
}

/** How long the input pauses before actually scanning: scanning the whole document per keystroke means a full pass per character typed. */
const TYPE_DEBOUNCE_MS = 260

export function usePdfFind({
  pdfDoc,
  numPages,
}: {
  pdfDoc: PDFDocumentProxy | null
  numPages: number
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [pages, setPages] = useState<PdfFindPage[]>([])
  const [scanned, setScanned] = useState(0)
  const [running, setRunning] = useState(false)
  const [hit, setHit] = useState<PdfFindHit | null>(null)
  const tokenRef = useRef(0)

  useEffect(() => {
    const token = ++tokenRef.current
    setPages([])
    setScanned(0)
    setHit(null)
    const q = query.trim()
    if (!pdfDoc || !q || numPages <= 0) {
      setRunning(false)
      return
    }
    setRunning(true)
    const timer = window.setTimeout(() => {
      void (async () => {
        const collected: PdfFindPage[] = []
        let lastPushed = 0
        try {
          for (let pageNum = 1; pageNum <= numPages; pageNum++) {
            if (token !== tokenRef.current) return
            try {
              const page = await pdfDoc.getPage(pageNum)
              const vp = page.getViewport({ scale: 1 })
              const content = await page.getTextContent()
              const res = findInPage(content.items as PdfFindItem[], q, {
                width: vp.width,
                height: vp.height,
              })
              if (res) collected.push({ page: pageNum, count: res.count, quads: res.quads })
            } catch {
              // Skip a page that cannot be read (corrupted / encrypted); do not interrupt the whole-document search.
            }
            if (token !== tokenRef.current) return
            setScanned(pageNum)
            if (collected.length !== lastPushed && pageNum % 8 === 0) {
              lastPushed = collected.length
              setPages([...collected])
            }
            // Yield the main thread every 16 pages: scrolling and input must not be blocked by search.
            if (pageNum % 16 === 0) await new Promise((r) => setTimeout(r, 0))
          }
        } finally {
          if (token === tokenRef.current) {
            setPages([...collected])
            setRunning(false)
          }
        }
      })()
    }, TYPE_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [pdfDoc, numPages, query])

  const total = useMemo(() => pages.reduce((sum, p) => sum + p.count, 0), [pages])

  /** This hit's index in the whole-document order; used both for location and for previous / next. */
  const flatIndex = useMemo(() => {
    if (!hit) return -1
    let n = 0
    for (const p of pages) {
      if (p.page === hit.page) return n + Math.min(hit.index, p.count - 1)
      n += p.count
    }
    return -1
  }, [pages, hit])

  const locate = useCallback(
    (n: number): PdfFindHit | null => {
      if (total <= 0) return null
      const bounded = ((n % total) + total) % total
      let rest = bounded
      for (const p of pages) {
        if (rest < p.count) return { page: p.page, index: rest }
        rest -= p.count
      }
      return null
    },
    [pages, total],
  )

  const next = useCallback(() => {
    const target = locate(flatIndex + 1)
    if (target) setHit(target)
  }, [flatIndex, locate])

  const prev = useCallback(() => {
    const target = locate(flatIndex <= 0 ? total - 1 : flatIndex - 1)
    if (target) setHit(target)
  }, [flatIndex, locate, total])

  /** Highlights to draw on one page (including the current hit's index, so the highlight layer can deepen it). */
  const quadsOf = useCallback(
    (pageNum: number): { quads: PdfQuad[]; activeIndex: number } | null => {
      const found = pages.find((p) => p.page === pageNum)
      if (!found) return null
      return { quads: found.quads, activeIndex: hit?.page === pageNum ? hit.index : -1 }
    },
    [pages, hit],
  )

  const openBar = useCallback(() => setOpen(true), [])
  const closeBar = useCallback(() => {
    setOpen(false)
    setQuery('')
    setHit(null)
  }, [])

  /** On hit change, hand this page's rects to the outer layer for scroll positioning (used by PdfDocView's effect). */
  const activeQuad = useMemo(() => {
    if (!hit) return null
    const found = pages.find((p) => p.page === hit.page)
    const quad = found?.quads[hit.index]
    return quad ? { page: hit.page, quad } : null
  }, [hit, pages])

  return {
    open,
    openBar,
    closeBar,
    query,
    setQuery,
    pages,
    total,
    scanned,
    running,
    hit,
    /** Which hit it is now (1-based; 0 = not located yet). */
    index: flatIndex + 1,
    next,
    prev,
    quadsOf,
    activeQuad,
  }
}
