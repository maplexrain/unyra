/**
 * Settings → Input: shortcut settings and key bindings.
 *
 * Shown as a table: name / description / shortcut (with rebind and reset buttons) columns; rows
 * are separated by thin dividers only, no card per shortcut.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, AlertTriangle, Edit2, Keyboard, RotateCcw, Search, X } from 'lucide-react'
import { pane } from './Pane'
import {
  comboFromEvent,
  comboLabel,
  formatCombo,
  resetAllShortcuts,
  resetShortcut,
  setShortcut,
  setShortcutRecording,
  shortcutRows,
  type ShortcutRow,
} from '../lib/shortcuts'
import { t } from '../i18n'

interface Props {
  onToast: (msg: string) => void
}

type FilterCategory = 'all' | 'doc' | 'view'

/** Realistic physical keycap micro-component */
function KeyCap({
  children,
  isPending = false,
}: {
  children: React.ReactNode
  isPending?: boolean
}) {
  return (
    <kbd
      className={`inline-flex min-h-[22px] min-w-[22px] items-center justify-center rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold select-none transition-colors ${
        isPending
          ? 'animate-pulse border-dashed border-seal/60 bg-seal/10 text-seal-deep'
          : 'border-line-strong/70 bg-paper-deep text-ink-strong'
      }`}
    >
      {children}
    </kbd>
  )
}

/** Key-combo display component: split displayed in key-cap style */
function KeyComboDisplay({ comboText }: { comboText: string }) {
  const parts = comboText
    .split(' + ')
    .map((s) => s.trim())
    .filter(Boolean)
  if (parts.length === 0) return null

  return (
    <div className="flex items-center gap-1">
      {parts.map((p, idx) => (
        <span key={idx} className="flex items-center gap-1">
          {idx > 0 && <span className="text-[10px] text-ink-faint">+</span>}
          <KeyCap>{p}</KeyCap>
        </span>
      ))}
    </div>
  )
}

export default function InputPanel({ onToast }: Props) {
  const [rows, setRows] = useState<ShortcutRow[]>(shortcutRows)
  const [recordingId, setRecordingId] = useState<string | null>(null)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<FilterCategory>('all')

  const refresh = useCallback(() => setRows(shortcutRows()), [])

  // Recording-mode listener: record live when a new combo is pressed
  useEffect(() => {
    if (!recordingId) return
    setShortcutRecording(true)

    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()

      if (e.key === 'Escape') {
        setRecordingId(null)
        setError('')
        return
      }

      const combo = comboFromEvent(e)
      if (!combo) {
        // Only a modifier key pressed (Ctrl / Alt / Shift / Win): collect and render first, wait for the main key
        const mods: string[] = []
        if (e.ctrlKey) mods.push('Ctrl')
        if (e.altKey) mods.push('Alt')
        if (e.shiftKey) mods.push('Shift')
        if (e.metaKey) mods.push('Win')
        setPending(mods.join(' + '))
        return
      }

      const text = formatCombo(combo)
      const res = setShortcut(recordingId, text)
      if (res.ok) {
        setRecordingId(null)
        setError('')
        onToast(t('Shortcut changed to {0}', comboLabel(text)))
        refresh()
        return
      }

      // Combo conflict or already taken by the system: stay in key-recording mode and show a warning hint
      setError(res.error)
      setPending(text)
    }

    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      setShortcutRecording(false)
    }
  }, [recordingId, onToast, refresh])

  const startRecording = (id: string) => {
    setError('')
    setPending('')
    setRecordingId(id)
  }

  const cancelRecording = () => {
    setRecordingId(null)
    setError('')
    setPending('')
  }

  // Category and keyword filter
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((row) => {
      // Category filter
      if (category === 'doc' && !row.id.startsWith('doc.') && row.id !== 'learn.save') return false
      if (
        category === 'view' &&
        row.id !== 'learn.closeTab' &&
        row.id !== 'web.newTab' &&
        row.id !== 'learn.structPopout' &&
        row.id !== 'tools.screenshot'
      )
        return false

      // Keyword filter
      if (!q) return true
      const labelMatch = t(row.label).toLowerCase().includes(q)
      const hintMatch = t(row.hint).toLowerCase().includes(q)
      const comboMatch = row.combo.toLowerCase().includes(q)
      return labelMatch || hintMatch || comboMatch
    })
  }, [rows, search, category])

  const customCount = useMemo(() => rows.filter((r) => r.custom).length, [rows])

  return (
    <div className={pane(5, true)}>
      {/* Toolbar: category, search and reset */}
      <div className="flex flex-col gap-2.5 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCategory('all')}
              className={`rounded-md px-2.5 py-1 text-[11.5px] transition ${
                category === 'all' ? 'bg-seal/10 font-medium text-seal-deep' : 'text-ink-soft hover:text-ink'
              }`}
            >
              {t('All')} ({rows.length})
            </button>
            <button
              type="button"
              onClick={() => setCategory('doc')}
              className={`rounded-md px-2.5 py-1 text-[11.5px] transition ${
                category === 'doc' ? 'bg-seal/10 font-medium text-seal-deep' : 'text-ink-soft hover:text-ink'
              }`}
            >
              {t('Document operations')}
            </button>
            <button
              type="button"
              onClick={() => setCategory('view')}
              className={`rounded-md px-2.5 py-1 text-[11.5px] transition ${
                category === 'view' ? 'bg-seal/10 font-medium text-seal-deep' : 'text-ink-soft hover:text-ink'
              }`}
            >
              {t('Interface & views')}
            </button>
          </div>

          {customCount > 0 && (
            <button
              type="button"
              onClick={() => {
                resetAllShortcuts()
                setError('')
                cancelRecording()
                refresh()
                onToast(t('All shortcuts restored to defaults'))
              }}
              className="flex items-center gap-1.5 px-2 py-1 text-[11.5px] text-ink-soft transition hover:text-ink"
            >
              <RotateCcw size={12} />
              <span>{t('Reset all to defaults')}</span>
              <span className="text-[10px] text-ink-faint">{customCount}</span>
            </button>
          )}
        </div>

        <div className="relative w-full sm:w-56">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-2.5 text-ink-faint" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search shortcuts or actions...')}
            className="w-full rounded-md border border-line bg-card py-1.5 pl-7 pr-7 text-[12px] text-ink outline-none transition placeholder:text-ink-faint/70 focus:border-seal"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-2 rounded p-0.5 text-ink-faint hover:text-ink"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Shortcut table: name / description / shortcut and rebinding */}
      {filteredRows.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 text-center text-ink-faint">
          <Keyboard size={24} className="mb-1.5 opacity-40" />
          <p className="text-[12px]">{t('No matching shortcuts found')}</p>
        </div>
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line text-[10.5px] uppercase tracking-wide text-ink-faint">
                <th className="w-[28%] py-2 pr-3 font-medium">{t('Name')}</th>
                <th className="w-[38%] py-2 pr-3 font-medium">{t('Description')}</th>
                <th className="w-[34%] py-2 font-medium">{t('Shortcuts')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => {
                const isRecording = recordingId === row.id
                return (
                  <tr
                    key={row.id}
                    className={`border-b border-line/60 align-top transition-colors ${
                      isRecording ? 'bg-seal/[0.04]' : ''
                    }`}
                  >
                    <td className="py-2.5 pr-3 text-[12.5px] font-medium text-ink-strong">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{t(row.label)}</span>
                        {row.custom && !isRecording && (
                          <span className="text-[10px] font-normal text-seal-deep">{t('Modified')}</span>
                        )}
                        {row.conflict && (
                          <span className="flex items-center gap-1 text-[10px] font-normal text-warn-deep">
                            <AlertTriangle size={11} />
                            <span>{t('Conflicts with "{0}"', row.conflict)}</span>
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-[11.5px] leading-relaxed text-ink-soft">
                      {t(row.hint)}
                      {isRecording && (
                        <div className="mt-1 flex flex-col gap-1 text-[10.5px]">
                          <span className="text-ink-soft">
                            {t('Press the new key combo directly on your keyboard (must include Ctrl / Alt / Win, or F1~F12).')}
                          </span>
                          {error && (
                            <span className="flex items-center gap-1 font-medium text-warn-deep">
                              <AlertCircle size={12} />
                              <span>{t(error)}</span>
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5">
                      {isRecording ? (
                        <div className="flex flex-wrap items-center gap-2">
                          {pending ? (
                            <div className="flex items-center gap-1">
                              {pending
                                .split(' + ')
                                .map((s) => s.trim())
                                .filter(Boolean)
                                .map((p, idx) => (
                                  <span key={idx} className="flex items-center gap-1">
                                    {idx > 0 && <span className="text-[10px] text-ink-faint">+</span>}
                                    <KeyCap>{p}</KeyCap>
                                  </span>
                                ))}
                              <span className="text-[10px] text-ink-faint">+</span>
                              <KeyCap isPending>?</KeyCap>
                            </div>
                          ) : (
                            <span className="flex items-center gap-1.5 text-[11px] font-medium text-seal-deep">
                              <Keyboard size={12} className="animate-pulse" />
                              <span>{t('Press key combo...')}</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={cancelRecording}
                            className="flex items-center gap-1 text-[11px] text-ink-soft transition hover:text-ink"
                          >
                            <X size={11} />
                            <span>{t('Cancel')}</span>
                            <kbd className="rounded border border-line px-1 py-0.2 font-mono text-[9.5px] text-ink-faint">
                              Esc
                            </kbd>
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <KeyComboDisplay comboText={comboLabel(row.combo)} />
                          <button
                            type="button"
                            onClick={() => startRecording(row.id)}
                            className="flex items-center gap-1 text-[11px] text-ink-soft transition hover:text-seal-deep"
                            title={t('Change shortcut')}
                          >
                            <Edit2 size={11} />
                            <span>{t('Change key')}</span>
                          </button>
                          {row.custom && (
                            <button
                              type="button"
                              onClick={() => {
                                resetShortcut(row.id)
                                setError('')
                                refresh()
                                onToast(t('Shortcut restored to default'))
                              }}
                              className="flex items-center gap-1 text-[11px] text-ink-faint transition hover:text-ink"
                              title={t('Restore default {0}', comboLabel(row.def))}
                            >
                              <RotateCcw size={11} />
                              <span>{t('Reset')}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[10.5px] leading-relaxed text-ink-faint">
        {t('Reserved system shortcuts and input focus rules still apply to keep key actions and typing working.')}
      </p>
    </div>
  )
}
