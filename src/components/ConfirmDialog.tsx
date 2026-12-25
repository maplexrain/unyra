import { useEffect, useState, useMemo, useRef } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { useEscapeKey } from '../lib/useEscape'
import { useLeaving } from '../lib/presence'
import { t } from '../i18n'
import ModalScrim from './ModalScrim'

interface Props {
  title: string
  /** Body description, may span multiple lines */
  message: string
  confirmLabel?: string
  onConfirm: () => void
  onCancel: () => void
  /**
   * Third (secondary) action: the plain button sandwiched between 'cancel' and the primary
   * button.
   * For three-way confirmations (e.g. 'discard changes and close' on tab close, 'save as…' on
   * save conflict); omit this prop and the button is absent, ordinary two-button confirmation
   * works as before.
   */
  extraLabel?: string
  onExtra?: () => void
  /**
   * Overlay z-index. Default z-[60]; topology popovers are z-[80], so a delete confirmation
   * triggered inside a popover must be raised to z-[90], otherwise the dialog is covered by the
   * popover and looks like 'clicking delete did nothing'.
   */
  z?: 'z-50' | 'z-[60]' | 'z-[70]' | 'z-[90]'
}

/**
 * Destructive-operation confirmation dialog (large font and fast keyboard-flow interaction):
 *
 * 1. Font size raised overall, more breathing room in layout, no cramped feel;
 * 2. Buttons carry shortcut hints ([Enter ↵] confirm save, [D] discard changes, [Esc] cancel);
 * 3. Keyboard events take over natively: pressing Enter / D / Esc fires the matching action the
 *    instant it is pressed, no mouse needed at all.
 */
export default function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Delete',
  onConfirm,
  onCancel,
  extraLabel,
  onExtra,
  z = 'z-[60]',
}: Props) {
  // Cancel goes through the exit animation; confirm is 'something already done', execute directly, no need to wait for the animation
  const { leaving, close } = useLeaving(onCancel)

  useEscapeKey(close)

  // Option sequence: focus the confirm primary button by default; Tab / arrow keys rotate focus freely
  const options = useMemo<Array<'cancel' | 'extra' | 'confirm'>>(() => {
    return extraLabel && onExtra ? ['cancel', 'extra', 'confirm'] : ['cancel', 'confirm']
  }, [extraLabel, onExtra])

  const [selected, setSelected] = useState<'cancel' | 'extra' | 'confirm'>('confirm')

  const cancelRef = useRef<HTMLButtonElement | null>(null)
  const extraRef = useRef<HTMLButtonElement | null>(null)
  const confirmRef = useRef<HTMLButtonElement | null>(null)

  // On mount and whenever the selected option changes, lock DOM focus onto the matching option button
  useEffect(() => {
    const el =
      selected === 'confirm'
        ? confirmRef.current
        : selected === 'extra'
          ? extraRef.current
          : cancelRef.current
    if (el) {
      el.focus()
    }
  }, [selected])

  // Extra focus fallback on the first mounted frame, ensuring focus is available right after the overlay finishes rendering
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      confirmRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  // Keyboard shortcut flow: Tab / arrow keys switch freely, Enter confirms the currently selected option, D quickly discards
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore when an input field is focused
      const target = e.target as HTMLElement | null
      const isInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (isInput) return

      if (e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        const step = e.shiftKey ? -1 : 1
        setSelected((cur) => {
          const idx = options.indexOf(cur)
          return options[(idx + step + options.length) % options.length]
        })
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault()
        e.stopPropagation()
        setSelected((cur) => {
          const idx = options.indexOf(cur)
          return options[(idx + 1) % options.length]
        })
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault()
        e.stopPropagation()
        setSelected((cur) => {
          const idx = options.indexOf(cur)
          return options[(idx - 1 + options.length) % options.length]
        })
      } else if (e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        if (selected === 'confirm') {
          onConfirm()
        } else if (selected === 'extra' && onExtra) {
          onExtra()
        } else if (selected === 'cancel') {
          close()
        }
      } else if ((e.key === 'd' || e.key === 'D') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (extraLabel && onExtra) {
          e.preventDefault()
          e.stopPropagation()
          onExtra()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [options, selected, onConfirm, extraLabel, onExtra, close])

  return (
    <ModalScrim z={z} leaving={leaving} onClose={close}>
      <div
        role="alertdialog"
        aria-label={title}
        className={`w-full max-w-[540px] rounded-2xl border border-line-strong bg-paper shadow-[0_24px_64px_rgba(31,27,23,0.3)] ${
          leaving ? 'moji-dialog-out' : 'moji-dialog-in'
        }`}
      >
        <div className="flex items-start gap-3 border-b border-line px-6 py-4">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-seal/12 text-seal">
            <AlertTriangle size={16} />
          </span>
          <h2 className="min-w-0 flex-1 text-[16px] font-semibold text-ink-strong">
            {title}
          </h2>
          <button
            type="button"
            title={t('Close')}
            onClick={close}
            className="flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/70 hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-6 py-5 text-[14px] leading-relaxed text-ink">
          <p className="whitespace-pre-line text-ink-soft">{message}</p>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-line px-6 py-4">
          {/* 1. Cancel button */}
          <button
            ref={cancelRef}
            type="button"
            onClick={close}
            onFocus={() => setSelected('cancel')}
            onMouseEnter={() => setSelected('cancel')}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2 text-[13px] transition outline-none cursor-pointer ${
              selected === 'cancel'
                ? 'bg-line/70 text-ink ring-2 ring-seal ring-offset-2 ring-offset-paper'
                : 'text-ink-soft hover:bg-line/60 hover:text-ink'
            }`}
          >
            <span className="whitespace-nowrap">{t('Cancel')}</span>
            <kbd
              className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium shadow-2xs ${
                selected === 'cancel'
                  ? 'border-seal/60 bg-seal/20 text-seal'
                  : 'border-line bg-card/60 text-ink-faint'
              }`}
            >
              {selected === 'cancel' ? '↵ Enter' : 'Esc'}
            </kbd>
          </button>

          {/* 2. Secondary action button (e.g. discard changes and close) */}
          {extraLabel && onExtra && (
            <button
              ref={extraRef}
              type="button"
              onClick={onExtra}
              onFocus={() => setSelected('extra')}
              onMouseEnter={() => setSelected('extra')}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-4 py-2 text-[13px] font-medium transition outline-none cursor-pointer ${
                selected === 'extra'
                  ? 'border-seal/80 bg-seal/15 text-seal ring-2 ring-seal ring-offset-2 ring-offset-paper'
                  : 'border-line/70 bg-card/40 text-ink hover:bg-line/60 hover:text-ink-strong'
              }`}
            >
              <span className="whitespace-nowrap">{extraLabel}</span>
              <kbd
                className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium shadow-2xs ${
                  selected === 'extra'
                    ? 'border-seal/60 bg-seal text-white'
                    : 'border-line bg-card text-ink-faint'
                }`}
              >
                {selected === 'extra' ? '↵ Enter' : 'D'}
              </kbd>
            </button>
          )}

          {/* 3. Confirm primary button (e.g. save and close) */}
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            onFocus={() => setSelected('confirm')}
            onMouseEnter={() => setSelected('confirm')}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2 text-[13px] font-medium transition outline-none cursor-pointer ${
              selected === 'confirm'
                ? 'bg-seal text-white shadow-sm hover:bg-seal-deep ring-2 ring-seal ring-offset-2 ring-offset-paper'
                : 'bg-seal/80 text-white hover:bg-seal'
            }`}
          >
            <span className="whitespace-nowrap">{t(confirmLabel)}</span>
            <kbd
              className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium shadow-2xs ${
                selected === 'confirm'
                  ? 'border-white/50 bg-white/25 text-white'
                  : 'border-white/35 bg-white/15 text-white'
              }`}
            >
              {selected === 'confirm' ? '↵ Enter' : '↵'}
            </kbd>
          </button>
        </div>
      </div>
    </ModalScrim>
  )
}
