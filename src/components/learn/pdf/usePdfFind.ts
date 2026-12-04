/**
 * PDF 文档内查找的驱动 hook（PdfDocView 专用）。
 *
 * 三件事：
 * 1. **按页顺序扫**：`page.getTextContent()` 逐页取，纯函数 `findInPage` 算命中与矩形，
 *    每 8 页（或扫完）才把结果推给界面——1000 页的文档不会把 React 拖成幻灯片。
 * 2. **可中断**：query 一变就换 token，旧那一轮在下一页处自己退出，不做「清空再重来」的竞态。
 * 3. **定位与计数分开**：扫的过程中就能看到「已找到 N 处 · 扫描 x/y」，按 Enter 才跳，
 *    不替用户跳走——搜索是顺手的事，不该把正在读的那页拽跑。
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
  /** 该页内的第几个命中（0 起） */
  index: number
}

/** 输入停顿多久才真的开扫：逐字扫整份文档等于每敲一个字跑一趟全文 */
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
              // 单页取不到（损坏 / 加密）就跳过，不打断整份的查找
            }
            if (token !== tokenRef.current) return
            setScanned(pageNum)
            if (collected.length !== lastPushed && pageNum % 8 === 0) {
              lastPushed = collected.length
              setPages([...collected])
            }
            // 每 16 页让一次主线程：滚动与输入不该被查找挡住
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

  /** 命中在「全文档顺序」里的下标：定位与上一处 / 下一处都用它 */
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

  /** 某一页要画的高亮（含「当前这一处」的下标，供高亮层加深） */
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

  /** 命中变化时把这一页的矩形交给外层滚动定位（PdfDocView 的 effect 用） */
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
    /** 当前是第几处（1 起，0 = 还没定位） */
    index: flatIndex + 1,
    next,
    prev,
    quadsOf,
    activeQuad,
  }
}
