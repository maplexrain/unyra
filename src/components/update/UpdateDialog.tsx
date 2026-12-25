import { useEffect, useMemo } from 'react'
import { Loader2, RefreshCw, X } from 'lucide-react'
import { useLeaving } from '../../lib/presence'
import ModalScrim from '../ModalScrim'
import ChannelBadge from './ChannelBadge'
import { t } from '../../i18n'
import { installUpdate, notesHtml, openReleasePage, updateFailText, useUpdateState } from '../../lib/update'

/**
 * Update confirmation dialog.
 *
 * Rendered by the App (not in the top bar; see the note on UpdateButton). It appears only
 * after the user actively clicks the update entry — it does not pop up once the download
 * finishes.
 *
 * After clicking 'update now': the main process launches the installer and closes the app,
 * then reopens it automatically after install. For that half-second the dialog changes to
 * 'Updating…', so the user knows their click took effect; if the installer fails to launch
 * (rare), the state falls to error, the dialog shows the reason on the spot, and the app
 * stays open.
 */
interface Props {
  onClose: () => void
}

export default function UpdateDialog({ onClose }: Props) {
  const state = useUpdateState()
  const { leaving, close } = useLeaving(onClose)
  const installing = state?.phase === 'installing'
  const failed = state?.phase === 'error'
  const notes = state?.notes
  const html = useMemo(() => notesHtml(notes), [notes])

  // Do not allow closing while installing: pressing Escape during that half-second would look like a cancel, but the installer has already been launched.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !installing) close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close, installing])

  const title = installing ? t('Updating') : failed ? t('The update did not finish') : t('New version found')

  return (
    <ModalScrim z="z-[60]" leaving={leaving} onClose={close} closeOnBackdrop={!installing}>
      <div
        role="alertdialog"
        aria-label={title}
        className={
          'w-full max-w-md rounded-2xl border border-line-strong bg-paper shadow-[0_24px_64px_rgba(31,27,23,0.3)] ' +
          (leaving ? 'moji-dialog-out' : 'moji-dialog-in')
        }
      >
        <div className="flex items-start gap-2.5 border-b border-line px-5 py-3">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-seal/12 text-seal">
            {installing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={13} />}
          </span>
          <h2 className="min-w-0 flex-1 text-[15px] font-semibold text-ink-strong">{title}</h2>
          {!installing && (
            <button
              type="button"
              title={t('Close')}
              onClick={close}
              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/70 hover:text-ink"
            >
              <X size={15} />
            </button>
          )}
        </div>

        <div className="px-5 py-4 text-[13px] leading-relaxed text-ink">
          {installing ? (
            <p className="text-ink-soft">
              {t('Unyra is closing to install v{0}; it reopens automatically when done. Give it a dozen seconds.', state?.version ?? '')}
            </p>
          ) : failed ? (
            <p className="text-warn-deep">{t(updateFailText(state?.reason, state?.detail))}</p>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <code className="rounded bg-paper-deep px-1.5 py-0.5 font-mono text-[12px] text-ink-soft">
                  v{state?.current ?? ''}
                </code>
                <span className="text-ink-faint">→</span>
                <code className="rounded bg-seal/10 px-1.5 py-0.5 font-mono text-[12px] font-medium text-seal-deep">
                  v{state?.version ?? ''}
                </code>
                <ChannelBadge version={state?.version} size="sm" />
              </div>
              <p className="mt-2 text-ink-soft">
                {t('The new version is downloaded and ready to install. Unyra closes before installing and reopens automatically when done.')}
              </p>

              {html && (
                <div className="mt-3 max-h-[38vh] overflow-y-auto rounded-lg border border-line bg-card px-3 py-2">
                  <div className="moji-agent-md" dangerouslySetInnerHTML={{ __html: html }} />
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          {state?.releaseUrl && !installing && (
            <button
              type="button"
              onClick={() => void openReleasePage()}
              className="mr-auto rounded-lg px-2 py-1.5 text-[11.5px] text-ink-faint transition hover:bg-line/60 hover:text-ink"
            >
              {t('View release page')}
            </button>
          )}
          {installing ? (
            <span className="text-[11.5px] text-ink-faint">{t('Switching versions...')}</span>
          ) : failed ? (
            <button
              type="button"
              onClick={close}
              className="rounded-lg bg-seal px-3.5 py-1.5 text-[12px] font-medium text-white shadow-sm transition hover:bg-seal-deep"
            >
              {t('Got it')}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={close}
                className="rounded-lg px-3.5 py-1.5 text-[12px] text-ink-soft transition hover:bg-line/60 hover:text-ink"
              >
                {t('Later')}
              </button>
              <button
                type="button"
                onClick={() => void installUpdate()}
                className="rounded-lg bg-seal px-3.5 py-1.5 text-[12px] font-medium text-white shadow-sm transition hover:bg-seal-deep"
              >
                {t('Update now')}
              </button>
            </>
          )}
        </div>
      </div>
    </ModalScrim>
  )
}
