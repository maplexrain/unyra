/**
 * PDF 文档查找条（页面右上角浮层）。
 *
 * 三个细节：
 * - 扫的过程中就显示进度（「12 处 · 扫描 340/800」）：1000 页的讲义要几秒，
 *   没有进度条的话用户会以为查找没反应，然后连按几次 Enter；
 * - Enter 下一处 / Shift+Enter 上一处，Esc 只是收起查找条、**不清空关键词**期，
 *   重新 Ctrl+F 还能从上次的词继续；
 * - 输入框自己拿焦点，但点击画布不会丢词——浮层不拦截页面上的选择与滚动。
 */
import { memo, useEffect, useRef } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { t } from '../../../i18n'

export const PdfFindBar = memo(function PdfFindBar({
  query,
  onQuery,
  onNext,
  onPrev,
  onClose,
  total,
  index,
  scanned,
  numPages,
  running,
}: {
  query: string
  onQuery: (next: string) => void
  onNext: () => void
  onPrev: () => void
  onClose: () => void
  total: number
  index: number
  scanned: number
  numPages: number
  running: boolean
}) {
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  return (
    <div
      data-pdf-find
      className="no-print absolute right-4 top-12 z-30 flex w-[290px] flex-col gap-1 rounded-xl border border-line-strong bg-card/95 px-2.5 py-2 shadow-lg backdrop-blur"
    >
      <div className="flex items-center gap-1.5">
        <Search size={13} className="shrink-0 text-ink-faint" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (e.shiftKey) onPrev()
              else onNext()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              onClose()
            }
          }}
          placeholder={t('在本文档中查找')}
          className="h-6 min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-ink-faint"
        />
        {query.trim() ? (
          <span className="shrink-0 tabular-nums text-[10.5px] text-ink-faint">
            {total > 0 ? t('{0} / {1}', index || 1, total) : running ? t('查找中') : t('无结果')}
          </span>
        ) : null}
        <button
          type="button"
          onClick={onPrev}
          disabled={total <= 0}
          title={t('上一处 (Shift+Enter)')}
          className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-soft transition hover:text-ink disabled:opacity-35"
        >
          <ChevronUp size={13} />
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={total <= 0}
          title={t('下一处 (Enter)')}
          className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-soft transition hover:text-ink disabled:opacity-35"
        >
          <ChevronDown size={13} />
        </button>
        <button
          type="button"
          onClick={onClose}
          title={t('关闭查找 (Esc)')}
          className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-faint transition hover:text-ink"
        >
          <X size={13} />
        </button>
      </div>
      {running && numPages > 0 ? (
        <span className="tabular-nums text-[10px] text-ink-faint">
          {t('扫描 {0} / {1} 页', scanned, numPages)}
        </span>
      ) : null}
    </div>
  )
})
