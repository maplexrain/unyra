/**
 * Custom-drawn window control buttons (minimize / maximize / close).
 *
 * The app is a borderless window (see frame:false in electron/main.ts); the system title bar
 * is gone, so these three buttons are the renderer's job. They only appear in Electron —
 * `native()` throws outside Electron, so probe first and render after, avoiding dead-looking
 * fake buttons in the browser.
 *
 * Note: these buttons must carry `-webkit-app-region: no-drag`, otherwise they land in the
 * draggable area and clicks are treated as dragging the window instead of pressing a
 * button.
 */

import { useEffect, useState } from 'react'
import { Minus, Square, Copy, X } from 'lucide-react'
import { isElectron, isMac, native } from '../ai/http'
import { t } from '../i18n'

/** onlyClose: the login page has no top bar, so only a single close X is attached */
export default function WindowControls({ onlyClose = false }: { onlyClose?: boolean }) {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    if (!isElectron() || isMac()) return
    const w = native().window
    let alive = true
    void w.isMaximized().then((v) => {
      if (alive) setMaximized(v)
    })
    // The subscription returns an unsubscribe function, which must be called on unmount; otherwise listeners accumulate on remount.
    const off = w.onMaximizeChange(setMaximized)
    return () => {
      alive = false
      off()
    }
  }, [])

  if (!isElectron() || isMac()) return null
  const w = native().window

  const btn =
    'no-drag flex h-7 w-8 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/70 hover:text-ink'

  return (
    <div className="no-drag ml-0.5 flex shrink-0 items-center gap-0.5">
      {!onlyClose && (
        <>
          <button type="button" title={t('Minimize')} onClick={() => w.minimize()} className={btn}>
            <Minus size={14} />
          </button>
          <button
            type="button"
            title={maximized ? t('Restore') : t('Maximize')}
            onClick={() => w.toggleMaximize()}
            className={btn}
          >
            {maximized ? <Copy size={12} /> : <Square size={12} />}
          </button>
        </>
      )}
      <button
        type="button"
        title={t('Close')}
        onClick={() => w.close()}
        className="no-drag flex h-7 w-8 items-center justify-center rounded-md text-ink-soft transition hover:bg-seal hover:text-paper"
      >
        <X size={15} />
      </button>
    </div>
  )
}
