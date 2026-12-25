/**
 * Close confirmation dialog: on close, ask once 'close directly or minimize to tray'.
 *
 * It only appears when the close behavior is 'ask'; whether it shows is decided by the main
 * process (see attachCloseGuard in electron/main.ts). Checking 'do not ask again' before
 * choosing saves this choice as the policy — whether it saves 'close directly' or
 * 'minimize to tray' depends on the button clicked, there is no separate setting.
 */

import { useState } from 'react'
import { useEscapeKey } from '../lib/useEscape'
import { Minimize2, Power, X } from 'lucide-react'
import type { CloseAction } from '../lib/native'
import { t } from '../i18n'
import ModalScrim from './ModalScrim'

interface Props {
  /** User's choice: cancel means do not close this time, keep the window open */
  onDecide: (action: CloseAction, remember: boolean) => void
}

export default function CloseDialog({ onDecide }: Props) {
  const [remember, setRemember] = useState(false)

  // Esc matches the top-right X and the scrim click: do not close this time
  useEscapeKey(() => onDecide('cancel', false))

  return (
    <ModalScrim z="z-[70]" onClose={() => onDecide('cancel', false)}>
      <div
        role="alertdialog"
        aria-label={t('Close window')}
        className="moji-dialog-in w-full max-w-sm rounded-2xl border border-line-strong bg-paper shadow-[0_24px_64px_rgba(31,27,23,0.3)]"
      >
        <div className="flex items-start gap-2.5 border-b border-line px-5 py-3">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-seal/12 text-seal">
            <Power size={14} />
          </span>
          <h2 className="min-w-0 flex-1 text-[15px] font-semibold text-ink-strong">{t('Close this window?')}</h2>
          <button
            type="button"
            title={t('Not this time')}
            onClick={() => onDecide('cancel', false)}
            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/70 hover:text-ink"
          >
            <X size={15} />
          </button>
        </div>

        <div className="px-5 py-4 text-[13px] leading-relaxed text-ink-soft">
          <p>{t('Closing quits the app; minimizing to the tray keeps it running in the background — click the tray icon to come back.')}</p>
          <label className="mt-3 flex cursor-pointer select-none items-center gap-2 text-[12px] text-ink-soft">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-3.5 w-3.5 accent-seal"
            />
            {t('Do not ask again; always do this')}
          </label>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">
          <button
            type="button"
            onClick={() => onDecide('cancel', false)}
            className="rounded-lg px-3.5 py-1.5 text-[12px] text-ink-soft transition hover:bg-line/60 hover:text-ink"
          >
            {t('Cancel')}
          </button>
          <button
            type="button"
            onClick={() => onDecide('close', remember)}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-3.5 py-1.5 text-[12px] text-ink-soft transition hover:border-line-strong hover:text-ink"
          >
            <Power size={13} />
            {t('Quit')}
          </button>
          <button
            type="button"
            onClick={() => onDecide('tray', remember)}
            className="flex items-center gap-1.5 rounded-lg bg-ink px-3.5 py-1.5 text-[12px] font-medium text-paper shadow-sm transition hover:opacity-90"
          >
            <Minimize2 size={13} />
            {t('Minimize to tray')}
          </button>
        </div>
      </div>
    </ModalScrim>
  )
}
