import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, ChevronDown, Globe } from 'lucide-react'
import { LOCALES, LOCALE_LABEL, t, useLocale } from '../../../i18n'
import { changeUiLocale } from '../../../lib/uiLocale'

/**
 * Compact language picker for the gate header: a pill showing the current language that opens a
 * three-column popover (the twelve locales used to be laid out inline and wrapped into four rows).
 * Dismisses on outside pointer-down or Escape; picking a locale applies it immediately.
 */
export default function LoginLanguageMenu() {
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={rootRef} className="login-lang">
      <button
        type="button"
        className="login-lang__btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="login-lang-pop"
        aria-label={t('Switch language')}
        title={t('Switch language')}
        onClick={() => setOpen((v) => !v)}
      >
        <Globe size={13} className="login-lang__globe" />
        <span className="login-lang__cur">{LOCALE_LABEL[locale] ?? locale}</span>
        <ChevronDown size={12} className={`login-lang__chev${open ? ' is-open' : ''}`} />
      </button>

      {open && (
        <div id="login-lang-pop" role="menu" className="login-lang__pop">
          <div className="login-lang__grid">
            {LOCALES.map((l, i) => {
              const active = locale === l
              return (
                <button
                  key={l}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  lang={l}
                  className={`login-lang__item${active ? ' is-active' : ''}`}
                  style={{ '--i': i } as CSSProperties}
                  onClick={() => {
                    setOpen(false)
                    void changeUiLocale(l)
                  }}
                >
                  <span className="login-lang__name">{LOCALE_LABEL[l]}</span>
                  {active && <Check size={12} className="login-lang__check" />}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}