/**
 * **Page-height conversion table** for continuous PDF scroll mode (PdfDocView only):
 *
 * There is one converter for 'scroll position ↔ page number'. The old approach had
 * onScroll estimate page number from a uniform page height while IntersectionObserver
 * wrote back exact page numbers; when the two writers disagreed the active window
 * jittered and pages mounted / unmounted repeatedly (one main cause of scroll stutter).
 * Now currentPage is derived only by onScroll through this table (the observer only
 * triggers rendering and text extraction, no longer writes page numbers), and mixed
 * page sizes (landscape / mixed paper) accumulate precisely by **measured baseline
 * size**; pages that cannot be measured use page 1 / the fallback size as placeholder,
 * matching the placeholder DOM's actual height, so the estimate always keeps up with
 * the real layout.
 *
 * Key property: the table stores prefix sums of **baseline height at scale=1**; zoom is
 * only multiplied at query time — scaling does not require rebuilding the table (CSS
 * page gap my-4 and container padding do not scale, they are constant terms).
 */

export interface PdfPageSize {
  width: number
  height: number
}

/** Gap between page blocks: the page's own my-4 (16 + 16) */
const BLOCK_GAP = 32
/** Table-header constant: container p-4 top padding (16) + first page my-4 top margin (16) */
const LEAD = 32

export class PdfPageMetrics {
  /** Measured page's baseline size at scale=1 (reported when the page mounts, reused across zoom) */
  private base = new Map<number, PdfPageSize>()
  /** Fallback baseline size for pages that cannot be measured (defaults to page 1; setFallback after load) */
  private fallback: PdfPageSize = { width: 595, height: 842 }
  /** Baseline height prefix sum: S[p] = sum of baseline heights of pages 1..p (zoom-independent) */
  private S: number[] = [0]
  private dirty = true

  constructor(fallback?: PdfPageSize) {
    if (fallback) this.fallback = fallback
  }

  /** Update the fallback size after document load (page 1's baseline size) */
  setFallback(size: PdfPageSize): void {
    this.fallback = size
    this.dirty = true
  }

  /**
   * Register one page's baseline size. Returns true = changed (the caller refreshes
   * size-dependent views based on it); a duplicate report of the same value (React
   * remount, etc.) counts as no change and triggers no invalidation.
   */
  setBase(pageNum: number, size: PdfPageSize): boolean {
    const prev = this.base.get(pageNum)
    if (prev && prev.width === size.width && prev.height === size.height) return false
    this.base.set(pageNum, size)
    this.dirty = true
    return true
  }

  /** A page's baseline size; falls back to the fallback size when unmeasurable (same convention as the placeholder DOM) */
  sizeOf(pageNum: number): PdfPageSize {
    return this.base.get(pageNum) ?? this.fallback
  }

  /** Ensure the prefix sum covers numPages (lazy rebuild: one O(n) computation on first query after sizes are registered) */
  private ensure(numPages: number): void {
    if (!this.dirty && this.S.length - 1 >= numPages) return
    const S: number[] = [0]
    for (let p = 1; p <= numPages; p++) {
      S[p] = S[p - 1] + this.sizeOf(p).height
    }
    this.S = S
    this.dirty = false
  }

  /** Scroll coordinate of the top of page p's block (including page gap and header constant; needs S[p-1], ensure prefix sum covered first) */
  pageTop(pageNum: number, zoom: number): number {
    this.ensure(Math.max(0, pageNum - 1))
    return LEAD + this.S[Math.max(0, pageNum - 1)] * zoom + (pageNum - 1) * BLOCK_GAP
  }

  /**
   * Which page the scroll anchor y (usually scrollTop + clientHeight * 0.3, i.e. the
   * upper third of the viewport) lands on. Binary search, O(log n) — no burden even
   * when onScroll calls it every frame.
   */
  pageAt(y: number, zoom: number, numPages: number): number {
    if (numPages <= 0) return 1
    this.ensure(numPages)
    let lo = 1
    let hi = numPages
    let ans = 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (this.pageTop(mid, zoom) <= y) {
        ans = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    return ans
  }
}
