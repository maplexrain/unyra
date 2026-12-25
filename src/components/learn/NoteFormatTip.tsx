import { useState } from 'react'
import { Check, FileCode, Star } from 'lucide-react'
import {
  NOTE_FORMATS,
  NOTE_FORMAT_META,
  type NoteFormat,
  getDefaultNoteFormat,
  setDefaultNoteFormat,
} from '../../learn/noteFormat'
import { t } from '../../i18n'

interface Props {
  currentFormat: NoteFormat
  onSelectFormat: (format: NoteFormat) => void
}

/**
 * Note source-type overlay:
 * - switch the current note's format (plain text / Markdown / HTML / Typst)
 * - pick one as the default format (later new notes use it)
 */
export default function NoteFormatTip({ currentFormat, onSelectFormat }: Props) {
  const [defaultFormat, setDefaultFmt] = useState<NoteFormat>(getDefaultNoteFormat)

  const handleSetDefault = (e: React.MouseEvent, fmt: NoteFormat) => {
    e.stopPropagation()
    setDefaultNoteFormat(fmt)
    setDefaultFmt(fmt)
  }

  return (
    <div
      role="tooltip"
      className="absolute left-full top-0 ml-2 z-30 w-72 rounded-none border border-line-strong/80 bg-card/95 p-3 shadow-xl backdrop-blur select-none animate-in fade-in zoom-in-95 duration-150"
    >
      {/* Header: title and icon */}
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-line/60">
        <div className="flex items-center gap-1.5">
          <FileCode size={15} className="text-seal" />
          <span className="text-[12px] font-semibold text-ink-strong tracking-wide">
            {t('Note source format')}
          </span>
        </div>
        <span className="text-[10.5px] text-ink-faint">
          {t('Default: {0}', NOTE_FORMAT_META[defaultFormat].label)}
        </span>
      </div>

      {/* List of the 4 types */}
      <div className="flex flex-col gap-1">
        {NOTE_FORMATS.map((fmt) => {
          const meta = NOTE_FORMAT_META[fmt]
          const isCurrent = currentFormat === fmt
          const isDefault = defaultFormat === fmt

          return (
            <div
              key={fmt}
              role="button"
              tabIndex={0}
              onClick={() => onSelectFormat(fmt)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelectFormat(fmt)
                }
              }}
              className={`group flex items-center justify-between px-2 py-1.5 rounded-none border text-left transition-colors cursor-pointer ${
                isCurrent
                  ? 'border-seal/50 bg-seal/10 text-ink-strong'
                  : 'border-transparent text-ink hover:bg-line/40 hover:border-line/60'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`flex h-5 w-7 shrink-0 items-center justify-center font-mono text-[10px] font-bold tracking-tight rounded-none border ${
                    isCurrent
                      ? 'border-seal/50 bg-seal/20 text-seal'
                      : 'border-line/60 bg-paper text-ink-soft group-hover:text-ink'
                  }`}
                >
                  {meta.badge}
                </span>

                <div className="min-w-0 flex flex-col">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] font-medium leading-none">{t(meta.label)}</span>
                    {isCurrent && <Check size={12} className="text-seal shrink-0" />}
                  </div>
                  <span className="text-[10.5px] text-ink-faint truncate leading-tight mt-0.5">
                    {t(meta.desc)}
                  </span>
                </div>
              </div>

              {/* Set-as-default action */}
              <div className="shrink-0 ml-2">
                {isDefault ? (
                  <span
                    title={t('Current default format')}
                    className="flex items-center gap-0.5 px-1.5 py-0.5 text-[9.5px] font-semibold text-seal bg-seal/15 border border-seal/30"
                  >
                    <Star size={10} className="fill-seal text-seal" />
                    {t('Default')}
                  </span>
                ) : (
                  <button
                    type="button"
                    title={t('Set as default for new notes')}
                    onClick={(e) => handleSetDefault(e, fmt)}
                    className="px-1.5 py-0.5 text-[10px] text-ink-faint opacity-60 hover:opacity-100 hover:text-seal hover:bg-line/60 border border-transparent hover:border-line transition-all"
                  >
                    {t('Set as default')}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {/* Bottom hint */}
      <div className="mt-2.5 pt-2 border-t border-line/40 text-[10.5px] text-ink-faint flex items-center justify-between">
        <span>{t('New notes use the current default format')}</span>
      </div>
    </div>
  )
}
