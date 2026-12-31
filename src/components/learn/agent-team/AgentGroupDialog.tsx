/**
 * Small modal asking for an agent-group name. Reused for creating and renaming groups.
 * Enter confirms, Escape cancels, empty / duplicate names are rejected.
 */
import { useEffect, useRef, useState } from 'react'
import { t } from '../../../i18n'

export function AgentGroupDialog({
  existingNames,
  mode = 'create',
  initialName = '',
  onConfirm,
  onCancel,
}: {
  existingNames: readonly string[]
  mode?: 'create' | 'rename'
  initialName?: string
  onConfirm: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initialName)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const trimmed = name.trim()
  const duplicate = Boolean(trimmed) && existingNames.includes(trimmed)
  const title = mode === 'rename' ? t('Rename group') : t('Create agent group')

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const submit = () => {
    if (!trimmed || duplicate) return
    onConfirm(trimmed)
  }

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/25 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div
        role="dialog"
        aria-label={title}
        data-agent-group-dialog
        data-agent-group-dialog-mode={mode}
        className="w-full max-w-[360px] rounded-2xl border border-line-strong bg-paper p-4 shadow-[0_24px_64px_rgba(31,27,23,0.3)]"
      >
        <h2 className="text-[14px] font-semibold text-ink-strong">{title}</h2>
        <p className="mt-1 text-[11.5px] text-ink-faint">
          {mode === 'rename'
            ? t('Enter a new name for this group')
            : t('Enter a name for the new agent group')}
        </p>
        <input
          ref={inputRef}
          data-agent-group-name-input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              submit()
            }
          }}
          placeholder={t('Group name')}
          className="mt-3 w-full rounded-lg border border-line-strong bg-card px-2.5 py-2 text-[13px] text-ink-strong outline-none focus:border-seal/70"
        />
        {duplicate ? (
          <div className="mt-1.5 text-[11px] text-warn">{t('A group with this name already exists')}</div>
        ) : null}
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-3 py-1.5 text-[12px] text-ink-soft transition hover:bg-line/60"
          >
            {t('Cancel')}
          </button>
          <button
            type="button"
            data-agent-group-create-confirm
            disabled={!trimmed || duplicate}
            onClick={submit}
            className="rounded-lg bg-seal px-3 py-1.5 text-[12px] font-medium text-white transition hover:bg-seal-deep disabled:cursor-not-allowed disabled:opacity-45"
          >
            {mode === 'rename' ? t('Rename agent group') : t('Create')}
          </button>
        </div>
      </div>
    </div>
  )
}
