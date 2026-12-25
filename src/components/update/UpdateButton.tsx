import { useEffect, useMemo, useRef } from 'react'
import { CheckCircle2, ExternalLink, PackageCheck, Sparkles } from 'lucide-react'
import { usePresence } from '../../lib/presence'
import ChannelBadge from './ChannelBadge'
import { formatBytes, notesHtml, openReleasePage, useUpdateState } from '../../lib/update'
import { useEscapeKey } from '../../lib/useEscape'
import { t } from '../../i18n'

/**
 * The update entry in the top bar.
 *
 * It appears **only after the download finishes** (phase === 'ready'): once a newer version is
 * found it starts downloading, and nothing shows on screen during the download. So when the user
 * sees this button, the package is already local — clicking is 'confirm install', not 'start
 * waiting a few minutes'.
 *
 * Hovering expands the update note (opens on pointer enter, closes on leave, same feel as the
 * account menu); the confirmation dialog opens only on click. No dialog, no focus steal, no
 * interruption of what the user is doing.
 */

/** Delay this long after the pointer leaves before closing: there is a pt-1 gap between button and panel */
const HOVER_CLOSE_MS = 90
/** Exit duration, aligned with .moji-wipe-corner-out in index.css (slightly longer; unmount after the animation finishes) */
const PANEL_EXIT_MS = 160

interface Props {
  /**
   * Open the confirmation dialog. The dialog is rendered by App, not here: the top bar carries
   * backdrop-blur, which makes fixed-position descendants reference the top bar, so the dialog
   * would shrink into a 56px-high strip.
   */
  onOpenUpdate: () => void
}

export default function UpdateButton({ onOpenUpdate }: Props) {
  const state = useUpdateState()
  const { setOpen, mounted, closing, open } = usePresence(false, PANEL_EXIT_MS)
  const closeTimer = useRef<number | null>(null)
  const notes = state?.notes
  const html = useMemo(() => notesHtml(notes), [notes])

  const openNow = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
    setOpen(true)
  }

  const closeSoon = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      setOpen(false)
    }, HOVER_CLOSE_MS)
  }

  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  // Collapse the panel on Escape (clicking outside needs no handling: pointer leave already closes it)
  useEscapeKey(() => setOpen(false))

  // Show nothing until the download is done — including not showing 'downloading', this is deliberate
  if (!state || state.phase !== 'ready') return null

  return (
    <div className="no-drag relative shrink-0" onMouseEnter={openNow} onMouseLeave={closeSoon}>
      <button
        type="button"
        title={t('New version {0} downloaded; click to update', state.version ?? '')}
        onClick={() => {
          setOpen(false)
          onOpenUpdate()
        }}
        onFocus={openNow}
        className={`group relative flex h-7 items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-[12px] font-medium transition-all duration-150 ${
          open ? 'text-seal-deep font-semibold' : 'text-seal-deep'
        }`}
      >
        <div className="relative flex items-center justify-center text-seal">
          <Sparkles size={13} className="animate-pulse" />
          <span className="absolute -top-0.5 -right-0.5 flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-seal opacity-75" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-seal" />
          </span>
        </div>
        <span className="font-semibold">{t('New version')}</span>
        <span className="rounded-md bg-seal/15 px-1 py-0.2 font-mono text-[10.5px] font-medium text-seal">
          v{state.version}
        </span>
      </button>

      {mounted && (
        <div className="absolute right-0 top-full z-30 pt-1.5">
          <div
            className={`w-[360px] max-w-[85vw] rounded-lg border border-line-strong/70 bg-card/95 p-3.5 shadow-2xl backdrop-blur-md ${
              closing ? 'moji-wipe-corner-out pointer-events-none' : 'moji-wipe-corner-in'
            }`}
          >
            {/* Top title bar */}
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-line/40">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-seal/15 text-seal shadow-2xs">
                  <PackageCheck size={15} />
                </span>
                <div>
                  <div className="text-[13px] font-semibold text-ink-strong truncate max-w-[190px]">
                    {state.releaseName?.trim() || t('Unyra v{0}', state.version ?? '')}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-ink-faint">
                    <span>v{state.current}</span>
                    <span>→</span>
                    <span className="font-medium text-seal-deep">v{state.version}</span>
                    <ChannelBadge version={state.version} size="sm" />
                  </div>
                </div>
              </div>

              <span className="rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 text-[10.5px] font-medium text-ok-deep shrink-0">
                {t('Ready · install now')}
              </span>
            </div>

            {/* Release notes body */}
            <div className="mt-2.5 max-h-[38vh] overflow-y-auto rounded-xl border border-line/40 bg-paper/50 p-2.5 moji-scroll-none dark:bg-paper/20">
              {html ? (
                <div className="moji-agent-md text-[12px]" dangerouslySetInnerHTML={{ __html: html }} />
              ) : (
                <p className="text-[11.5px] leading-relaxed text-ink-faint">{t('This release has no release notes.')}</p>
              )}
            </div>

            {/* Installer package info */}
            {state.fileName && (
              <div className="mt-2 flex items-center justify-between px-1 text-[10px] text-ink-faint">
                <span className="truncate max-w-[200px]" title={state.fileName}>
                  {state.fileName}
                </span>
                {state.size && <span className="tabular-nums">{formatBytes(state.size)}</span>}
              </div>
            )}

            {/* Install-now action button */}
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onOpenUpdate()
              }}
              className="mt-2.5 flex h-8.5 w-full items-center justify-center gap-1.5 rounded-lg bg-seal text-[12.5px] font-medium text-white shadow-sm transition-all hover:bg-seal-deep active:scale-[0.99]"
            >
              <CheckCircle2 size={13} />
              <span>{t('Install and restart now')}</span>
            </button>

            {/* Bottom footnote and release-page link */}
            <div className="mt-2 flex items-center justify-between border-t border-line/30 pt-2 text-[10.5px] text-ink-faint">
              <span>{t('Current sessions and notes are ready in real time')}</span>
              {state.releaseUrl && (
                <button
                  type="button"
                  title={t('Open this release page in the browser')}
                  onClick={() => void openReleasePage()}
                  className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-ink-soft transition hover:bg-line/60 hover:text-ink"
                >
                  <ExternalLink size={10} /> {t('GitHub releases')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
