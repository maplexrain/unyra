/**
 * Settings → Storage: where user data lives (display, switch, and restore default).
 */

import { useEffect, useState } from 'react'
import {
  Copy,
  FolderOpen,
  HardDrive,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { pickRoot, storageInfo } from '../../lib/storage'
import { type StorageInfo } from '../../lib/native'
import { type SwitchRootResult } from '../../lib/boot'
import { pane } from '../Pane'
import { t } from '../../i18n'

interface Props {
  onRootChanged: (dir?: string) => Promise<SwitchRootResult>
  onToast: (msg: string) => void
}

export function StoragePanel({ onRootChanged, onToast }: Props) {
  const [info, setInfo] = useState<StorageInfo | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void storageInfo()
      .then(setInfo)
      .catch(() => setInfo(null))
  }, [])

  const apply = async (dir?: string) => {
    setBusy(true)
    try {
      const res = await onRootChanged(dir)
      if (!res.ok) {
        onToast(t('Switch failed: {0}', res.error))
        return
      }
      setInfo(await storageInfo())
      onToast(t('Data storage location switched'))
    } catch (err) {
      onToast(err instanceof Error ? err.message : t('Switch failed'))
    } finally {
      setBusy(false)
    }
  }

  const choose = async () => {
    try {
      const picked = await pickRoot()
      if (picked.ok && picked.root) {
        await apply(picked.root)
        return
      }
      if (picked.canceled) return
      const manual = window.prompt(t('Enter the absolute path of the new storage directory:'), info?.root || '')
      if (manual && manual.trim()) {
        await apply(manual.trim())
      }
    } catch {
      const manual = window.prompt(t('Enter the absolute path of the new storage directory:'), info?.root || '')
      if (manual && manual.trim()) {
        await apply(manual.trim())
      }
    }
  }

  const copyPath = () => {
    if (!info?.root) return
    void navigator.clipboard
      .writeText(info.root)
      .then(() => onToast(t('Path copied to clipboard')))
      .catch(() => onToast(t('Failed to copy; please select manually')))
  }

  return (
    <div className={pane(5, true)}>
      {/* Header intro */}
      <div className="flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <HardDrive size={16} className="text-seal" />
            <h2 className="text-[14px] font-semibold text-ink-strong">{t('Data Storage')}</h2>
          </div>
          <p className="mt-1 text-[11.5px] text-ink-soft">
            {t('Manage physical storage location for profiles, notes, chat history, and graphs.')}
          </p>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-ok/40 bg-ok/10 px-2.5 py-1 text-[11px] text-ok-deep">
          <Sparkles size={11} />
          <span>{t('Local-first · Offline safe')}</span>
        </div>
      </div>

      {/* Current storage root directory card */}
      <section className="rounded-xl border border-line bg-card/60 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderOpen size={15} className="text-seal" />
            <span className="text-[13px] font-medium text-ink-strong">{t('Current storage directory')}</span>
          </div>
          {info && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                info.isDefault
                  ? 'border border-ok/40 bg-ok/10 text-ok-deep'
                  : 'border border-seal/30 bg-seal/10 text-seal-deep'
              }`}
            >
              {info.isDefault ? t('System default location') : t('Custom workspace')}
            </span>
          )}
        </div>

        {info?.rootRisk && (
          <div className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] leading-relaxed text-red-600 dark:text-red-300">
            {t('Warning: the data directory is inside the app install directory (or overlaps it). Updating wipes the install directory and deletes data—move the data directory outside it below and do not update until migration finishes.')}
          </div>
        )}

        {/* Path display bar */}
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-line bg-paper-deep/70 px-3 py-2">
          <span className="min-w-0 flex-1 break-all font-mono text-[11.5px] text-ink-strong">
            {info ? info.root : t('Reading storage path...')}
          </span>
          {info?.root && (
            <button
              type="button"
              onClick={copyPath}
              className="flex shrink-0 items-center gap-1 rounded-md border border-line-strong/60 bg-card px-2 py-1 text-[11px] text-ink-soft transition hover:border-line-strong hover:text-ink"
              title={t('Copy path')}
            >
              <Copy size={11} />
              <span>{t('Copy')}</span>
            </button>
          )}
        </div>

        {/* Action button group */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void choose()}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[12px] font-medium text-ink transition hover:border-line-strong hover:bg-card/80 disabled:opacity-50"
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <FolderOpen size={13} className="text-seal" />}
            <span>{t('Change storage location...')}</span>
          </button>
          <button
            type="button"
            disabled={busy || info?.isDefault !== false}
            onClick={() => void apply('')}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[12px] text-ink-soft transition hover:border-line-strong hover:text-ink disabled:opacity-40"
          >
            <RotateCcw size={12} />
            <span>{t('Restore default location')}</span>
          </button>
        </div>
      </section>

      {/* Storage structure explainer card */}
      <section className="flex flex-col gap-2">
        <div className="text-[12.5px] font-medium text-ink-strong">{t('Directory structure')}</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-xl border border-line bg-card p-3">
            <div className="font-mono text-[12px] font-medium text-seal-deep">users/{'{' + t('User') + '}'}/</div>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
              {t('User preferences, profile, and learning records.')}
            </p>
          </div>
          <div className="rounded-xl border border-line bg-card p-3">
            <div className="font-mono text-[12px] font-medium text-seal-deep">docs/</div>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
              {t('Teaching doc sources, Markdown notes, and knowledge graph.')}
            </p>
          </div>
          <div className="rounded-xl border border-line bg-card p-3">
            <div className="font-mono text-[12px] font-medium text-seal-deep">plugins/</div>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
              {t('Installed custom extensions.')}
            </p>
          </div>
        </div>
      </section>

      {/* Data safety guarantee note */}
      <div className="rounded-xl border border-line bg-card/60 p-3.5 text-[11px] leading-relaxed text-ink-soft">
        <div className="flex items-center gap-1.5 font-medium text-ink-strong">
          <ShieldCheck size={14} className="text-seal" />
          <span>{t('Safe storage migration')}</span>
        </div>
        <p className="mt-1">
          {t('Switching storage directory opens a separate workspace; ')}
          <span className="font-medium text-ink-strong">
            {t('all files in original directory will never be moved, modified, or deleted')}
          </span>
          {t('. To return to previous data, simply reselect the old path.')}
        </p>
      </div>
    </div>
  )
}
