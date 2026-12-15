import { useEffect, useRef, useState } from 'react'
import { AlertCircle, ListTree, Loader2, Save } from 'lucide-react'
import { t } from '../../../i18n'

/** One row of getOutline(): title text, absolute level, and the blockId used for navigation */
export interface DocxOutlineHeading {
  text: string
  level: number
  blockId: string
}

interface DocxSidebarProps {
  dirty: boolean
  /** false = read-only browsing; the save entry is disabled (editing must be explicitly enabled via the top-right button) */
  editing?: boolean
  saving: boolean
  saveError: string | null
  onSave: () => void
  outline: DocxOutlineHeading[]
  /** Re-read the outline when hovering the nav button, instead of scanning the whole document on every keystroke */
  onRefreshOutline: () => void
  onGoTo: (blockId: string) => void
}

/**
 * Narrow toolbar on the left of the DOCX tab, mimicking the vertical tab rail on the
 * left side of a browser: save and navigation entries are always visible; navigation does
 * not expand into a left panel but pops a tip window on hover.
 */
export default function DocxSidebar({
  dirty,
  editing = true,
  saving,
  saveError,
  onSave,
  outline,
  onRefreshOutline,
  onGoTo,
}: DocxSidebarProps) {
  const [navOpen, setNavOpen] = useState(false)
  const closeTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    }
  }, [])

  const cancelClose = (): void => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }

  const openNav = (): void => {
    cancelClose()
    onRefreshOutline()
    setNavOpen(true)
  }

  const closeNavSoon = (): void => {
    cancelClose()
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      setNavOpen(false)
    }, 120)
  }

  const baseLevel = outline.reduce((min, h) => Math.min(min, h.level), 9)

  return (
    <aside className="unyra-docx-rail" aria-label={t('导航')}>
      <button
        type="button"
        className="unyra-docx-rail__item"
        data-error={saveError ? 'true' : undefined}
        disabled={!editing || saving || (!dirty && !saveError)}
        title={!editing ? t('先切换到编辑模式才能保存') : (saveError ?? t('保存'))}
        aria-label={t('保存')}
        onClick={onSave}
      >
        {saving ? (
          <Loader2 size={16} className="animate-spin" />
        ) : saveError ? (
          <AlertCircle size={16} />
        ) : (
          <Save size={16} />
        )}
        <span>{saving ? t('保存中') : t('保存')}</span>
        {dirty && !saving ? <i className="unyra-docx-rail__dot" aria-hidden /> : null}
      </button>

      <div
        className="unyra-docx-rail__nav"
        onMouseEnter={openNav}
        onMouseLeave={closeNavSoon}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setNavOpen(false)
        }}
      >
        <button
          type="button"
          className="unyra-docx-rail__item"
          data-active={navOpen ? 'true' : undefined}
          aria-haspopup="dialog"
          aria-expanded={navOpen}
          aria-label={t('导航')}
          title={t('导航')}
          onFocus={openNav}
          onClick={openNav}
        >
          <ListTree size={16} />
          <span>{t('导航')}</span>
        </button>

        {navOpen ? (
          <div
            className="unyra-docx-nav-tip"
            role="dialog"
            aria-label={t('文档导航')}
            onMouseEnter={cancelClose}
            onMouseLeave={closeNavSoon}
          >
            <div className="unyra-docx-nav-tip__head">
              <span>{t('文档导航')}</span>
              <span className="unyra-docx-nav-tip__count">{outline.length}</span>
            </div>
            {outline.length === 0 ? (
              <p className="unyra-docx-nav-tip__empty">{t('这份文档没有标题')}</p>
            ) : (
              <div className="unyra-docx-nav-tip__list">
                {outline.map((h) => (
                  <button
                    key={h.blockId}
                    type="button"
                    className="unyra-docx-nav-tip__row"
                    style={{ paddingLeft: 8 + Math.max(0, h.level - baseLevel) * 13 }}
                    title={h.text}
                    onClick={() => {
                      onGoTo(h.blockId)
                      setNavOpen(false)
                    }}
                  >
                    <span className="unyra-docx-nav-tip__level">{h.level + 1}</span>
                    <span className="unyra-docx-nav-tip__text">{h.text || '—'}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </aside>
  )
}
