import { useEffect, useState } from 'react'
import { Check, Download, FileCode, FileText, FolderOpen, Loader2, Printer, X } from 'lucide-react'
import {
  EXPORT_FORMATS,
  exportFileName,
  type ExportFormat,
  type ExportPageSize,
  type ExportTheme,
} from '../../lib/exportDoc'
import ModalScrim from '../ModalScrim'
import { pane } from '../Pane'
import Switch from '../Switch'
import { t } from '../../i18n'

/**
 * Export document: opened with Ctrl+E (also the button on the right side of the tab bar).
 *
 * Unlike the learning-status and test-paper tips, this is a **modal dialog**: exporting is one
 * finite action, it does not need to stay on screen or be dragged into place. After it finishes the
 * dialog does not close itself — leaving the persisted path in place and offering 'show in folder'
 * is more useful than closing and popping a toast (a toast vanishes in seconds and the path cannot
 * be remembered).
 *
 * It does not know the store or the disk: how the source is read and the file written are all in
 * onExport (see runExport in LearnWorkspace), so this component can be read standalone.
 */

export interface ExportOptions {
  format: ExportFormat
  theme: ExportTheme
  /** Attach the user's annotations (this toggle is only offered for node docs that have annotations). */
  annotations: boolean
  /** Embed resource images as data URLs. */
  embedImages: boolean
  pageSize: ExportPageSize
  /** Print page numbers in the PDF footer. */
  pageNumbers: boolean
  /** PDF landscape. */
  landscape: boolean
}

export interface ExportResult {
  ok: boolean
  /** The user clicked cancel in the native dialog: not a failure, say nothing. */
  canceled?: boolean
  path?: string
  error?: string
}

interface Props {
  /** The title of the document to export (also the suggested filename). */
  title: string
  /** The meta line under the header title (node path, document kind, word count). */
  meta: string[]
  /** Whether this document has annotations to attach. */
  hasAnnotations: boolean
  /** Whether the preview already has a drawn function graph (no need to say 'the graph is exported too' otherwise). */
  hasPlots: boolean
  onExport: (opts: ExportOptions) => Promise<ExportResult>
  onReveal: (path: string) => void
  onClose: () => void
}

const ICONS: Record<ExportFormat, typeof FileText> = {
  md: FileText,
  html: FileCode,
  pdf: Printer,
}

const THEMES: Array<{ id: ExportTheme; label: string }> = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

const PAPERS: ExportPageSize[] = ['A4', 'A3', 'Letter']

export default function ExportDialog({
  title,
  meta,
  hasAnnotations,
  hasPlots,
  onExport,
  onReveal,
  onClose,
}: Props) {
  const [format, setFormat] = useState<ExportFormat>('html')
  const [theme, setTheme] = useState<ExportTheme>('light')
  const [annotations, setAnnotations] = useState(true)
  const [embedImages, setEmbedImages] = useState(true)
  const [pageSize, setPageSize] = useState<ExportPageSize>('A4')
  const [pageNumbers, setPageNumbers] = useState(true)
  const [landscape, setLandscape] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')

  const info = EXPORT_FORMATS.find((f) => f.id === format) ?? EXPORT_FORMATS[0]
  const fileName = exportFileName(title, format)
  /** The source file needs no color scheme or annotations (it is the source itself); PDF/HTML carry the option list. */
  const rich = format !== 'md'

  const run = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    setSaved('')
    try {
      const r = await onExport({ format, theme, annotations, embedImages, pageSize, pageNumbers, landscape })
      if (r.ok) setSaved(r.path ?? '')
      else if (!r.canceled) setError(r.error || t('Export failed'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Export failed'))
    } finally {
      setBusy(false)
    }
  }

  // Esc closes, Enter exports. Neither responds while export is in progress: tearing down the dialog midway would leave that export without a teardown.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        void run()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <ModalScrim z="z-[60]" onClose={onClose} closeOnBackdrop={!busy}>
      <div
        role="dialog"
        aria-label={t('Export document')}
        className="moji-dialog-in flex max-h-[88vh] w-full max-w-[600px] flex-col overflow-hidden rounded-2xl border border-line-strong bg-paper shadow-[0_24px_64px_rgba(31,27,23,0.3)]"
      >
        <header className="flex items-start gap-2.5 border-b border-line px-5 py-3">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-seal/12 text-seal">
            <Download size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-ink-strong">{t('Export document')}</h2>
            <p className="mt-0.5 truncate text-[11.5px] text-ink-faint" title={title}>
              {title}
            </p>
          </div>
          <button
            type="button"
            title={t('Close (Esc)')}
            disabled={busy}
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/70 hover:text-ink disabled:opacity-40"
          >
            <X size={15} />
          </button>
        </header>

        <div className={pane(3)}>
          {/* Three formats: one click switches, the hint line below switches with it */}
          <div className="grid grid-cols-3 gap-2">
            {EXPORT_FORMATS.map((f) => {
              const on = f.id === format
              const Icon = ICONS[f.id]
              return (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setFormat(f.id)}
                  className={
                    'flex flex-col items-start gap-1.5 rounded-xl border px-3 py-2.5 text-left transition ' +
                    (on
                      ? 'border-seal/55 bg-seal/8'
                      : 'border-line bg-card hover:border-line-strong')
                  }
                >
                  <span
                    className={
                      'flex h-7 w-7 items-center justify-center rounded-lg ' +
                      (on ? 'bg-seal/12 text-seal' : 'bg-line/50 text-ink-soft')
                    }
                  >
                    <Icon size={15} />
                  </span>
                  <span className={'text-[12.5px] ' + (on ? 'font-medium text-ink-strong' : 'text-ink')}>
                    {t(f.label)}
                  </span>
                  <span className="text-[10.5px] text-ink-faint">.{f.ext}</span>
                </button>
              )
            })}
          </div>

          <p className="px-0.5 text-[11.5px] leading-relaxed text-ink-faint">{t(info.hint)}</p>

          {rich && (
            <>
              <Seg
                label={t('Color scheme')}
                note={t('Light suits printing and sharing; dark follows on-screen reading')}
                value={theme}
                items={THEMES}
                onChange={setTheme}
              />

              {hasAnnotations && (
                <Switch
                  on={annotations}
                  onChange={setAnnotations}
                  label={t('Attach my annotations')}
                  hint={t('Annotated terms keep their dotted underline, and hovering shows the annotation')}
                />
              )}

              <Switch
                on={embedImages}
                onChange={setEmbedImages}
                label={t('Embed resource images into the file')}
                hint={t('Images are written into the export as data URLs so they survive on other machines; turn it off to keep only a note in place — the file gets much smaller')}
              />

              {hasPlots && (
                <p className="px-0.5 text-[11px] leading-relaxed text-ink-faint">
                  {t('Function plots in the document are exported exactly as drawn in the preview.')}
                </p>
              )}

              {format === 'pdf' && (
                <>
                  <Seg label={t('Paper')} note="" value={pageSize} items={PAPERS.map((p) => ({ id: p, label: p }))} onChange={setPageSize} />
                  <Switch on={pageNumbers} onChange={setPageNumbers} label={t('Page numbers in footer')} hint={t('The footer shows the document title on the left and "Page n of m" on the right')} />
                  <Switch on={landscape} onChange={setLandscape} label={t('Landscape layout')} hint={t('A better fit for wide tables and wide formulas')} />
                </>
              )}
            </>
          )}

          {!rich && (
            <p className="rounded-lg border border-line bg-card px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink-soft">
              {t('Source is exported as-is: formulas stay LaTeX, images stay a')} <span className="text-ink-strong">moji:static</span> {t('reference.')}
              {t('For a file readable outside Unyra, choose HTML or PDF.')}
            </p>
          )}

          {error && (
            <p className="rounded-lg border border-seal/40 bg-seal/8 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-seal-deep">
              {error}
            </p>
          )}

          {saved && (
            <div className="flex items-start gap-2 rounded-lg border border-ok/40 bg-ok/8 px-3.5 py-2.5">
              <Check size={14} className="mt-0.5 shrink-0 text-ok-deep" />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-ink-strong">{t('Exported')}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed break-all text-ink-soft">{saved}</p>
              </div>
              <button
                type="button"
                onClick={() => onReveal(saved)}
                className="flex shrink-0 items-center gap-1 rounded-md border border-line bg-card px-2 py-1 text-[11px] text-ink transition hover:border-line-strong"
              >
                <FolderOpen size={12} /> {t('Show in folder')}
              </button>
            </div>
          )}

          {meta.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 px-0.5 text-[11px] text-ink-faint">
              {meta.map((m) => (
                <span key={m}>{m}</span>
              ))}
            </div>
          )}
        </div>

        <footer className="flex items-center gap-2 border-t border-line px-5 py-3">
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-faint" title={fileName}>
            {fileName}
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg px-3.5 py-1.5 text-[12px] text-ink-soft transition hover:bg-line/60 hover:text-ink disabled:opacity-40"
          >
            {saved ? t('Done') : t('Cancel')}
          </button>
          <button
            type="button"
            onClick={() => void run()}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-lg bg-seal px-4 py-1.5 text-[12px] font-medium text-white transition hover:bg-seal-deep disabled:opacity-60"
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            {busy ? t('Exporting…') : t('Export')}
          </button>
        </footer>
      </div>
    </ModalScrim>
  )
}

/** One-row segmented selector (color / paper): few mutually exclusive options, a row of small buttons beats a dropdown. */
function Seg<T extends string>({
  label,
  note,
  value,
  items,
  onChange,
}: {
  label: string
  note: string
  value: T
  items: Array<{ id: T; label: string }>
  onChange: (next: T) => void
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-line bg-card px-3 py-2">
      <span className="text-[12.5px] text-ink-strong">{t(label)}</span>
      {note && <span className="min-w-0 flex-1 truncate text-[11px] text-ink-faint">{t(note)}</span>}
      <div className="ml-auto flex shrink-0 items-center gap-0.5 rounded-md border border-line bg-paper p-0.5">
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            onClick={() => onChange(it.id)}
            className={
              'rounded px-2 py-0.5 text-[11.5px] transition ' +
              (it.id === value ? 'bg-seal/12 text-seal-deep' : 'text-ink-soft hover:bg-line/60 hover:text-ink')
            }
          >
            {t(it.label)}
          </button>
        ))}
      </div>
    </div>
  )
}

