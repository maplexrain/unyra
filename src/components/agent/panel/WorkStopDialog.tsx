/**
 * Stop-work confirmation dialog: splits 'force stop' and 'stop with statement' into two
 * explicit paths.
 *
 * - Statement non-empty: after closing the current loop, send the statement as a Work channel
 *   message to the role and activate the role.
 * - Statement empty: only force stop is allowed; close the loop silently, without disturbing
 *   the role.
 *
 * Deletion is a separate flow (ConfirmDialog); this dialog must not mix 'delete context' with
 * 'stop a round'.
 */
import { useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { useEscapeKey } from '../../../lib/useEscape'
import { t } from '../../../i18n'
import ModalScrim from '../../ModalScrim'

export function WorkStopDialog({
  workName,
  onCancel,
  onForceStop,
  onStopWithStatement,
}: {
  workName: string
  onCancel: () => void
  onForceStop: () => void
  onStopWithStatement?: (statement: string) => void
}) {
  const [statement, setStatement] = useState('')
  useEscapeKey(onCancel)
  const canNotify = statement.trim().length > 0 && Boolean(onStopWithStatement)
  return (
    <ModalScrim z="z-[60]" onClose={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('Stop work “{0}”', workName)}
        className="w-full max-w-[560px] rounded-2xl border border-line-strong bg-paper shadow-[0_24px_64px_rgba(31,27,23,0.3)] moji-dialog-in"
      >
        <div className="flex items-start gap-3 border-b border-line px-6 py-4">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-seal/12 text-seal">
            <AlertTriangle size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-semibold text-ink-strong">{t('Stop work “{0}”', workName)}</h2>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-soft">
              {t('Stopping with a statement closes the loop, sends the statement to role, and reactivates it; without one it force-stops and role receives nothing.')}
            </p>
          </div>
          <button
            type="button"
            title={t('Close')}
            onClick={onCancel}
            className="flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/70 hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-6 py-5">
          <label className="mb-1.5 block text-[12px] font-medium text-ink-strong" htmlFor="work-stop-statement">
            {t('Stop note (optional)')}
          </label>
          <textarea
            id="work-stop-statement"
            data-work-stop-statement
            autoFocus
            rows={4}
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            placeholder={t('Example: stop this direction, keep existing material; continue from another thread later.')}
            className="w-full resize-y rounded-xl border border-line bg-card px-3 py-2.5 text-[13px] leading-relaxed text-ink outline-none transition placeholder:text-ink-faint focus:border-seal/60 focus:ring-2 focus:ring-seal/10"
          />
          <p className="mt-2 text-[11px] leading-relaxed text-ink-faint">
            {t('The statement enters the role context as a Work channel message; a forced stop does not.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line px-6 py-4">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-[13px] text-ink-soft transition hover:bg-line/60 hover:text-ink"
          >
            {t('Cancel')}
          </button>
          <button
            type="button"
            data-work-force-stop
            onClick={onForceStop}
            className="rounded-lg border border-line-strong bg-card px-4 py-2 text-[13px] font-medium text-ink transition hover:bg-line/50"
          >
            {t('Force stop')}
          </button>
          <button
            type="button"
            data-work-stop-notify
            disabled={!canNotify}
            onClick={() => onStopWithStatement?.(statement.trim())}
            className="rounded-lg bg-seal px-4 py-2 text-[13px] font-medium text-white shadow-sm transition hover:bg-seal-deep disabled:cursor-not-allowed disabled:bg-line disabled:text-ink-faint"
          >
            {t('Stop and notify role')}
          </button>
        </div>
      </div>
    </ModalScrim>
  )
}
