import { useState } from 'react'
import { BookOpen, FileCode, Languages } from 'lucide-react'
import VimIcon from './VimIcon'
import { useVimImeSwitch } from '../../lib/imeSwitch'
import { openVimPage } from '../../lib/vimPage'
import { t } from '../../i18n'

interface Props {
  enabled: boolean
  onToggle: () => void
  onOpenConfig: () => void
}

export default function VimFloatTip({ enabled, onToggle, onOpenConfig }: Props) {
  const [openingConfig, setOpeningConfig] = useState(false)
  // Auto-switch IME: back to a direct English input in normal mode, restore the original IME on returning to insert mode (see lib/imeSwitch)
  const [imeAuto, setImeAuto] = useVimImeSwitch()

  const handleOpen = async () => {
    setOpeningConfig(true)
    try {
      await onOpenConfig()
    } finally {
      setOpeningConfig(false)
    }
  }

  return (
    <div
      role="tooltip"
      className="absolute left-full top-0 ml-2 z-30 w-56 rounded-none border border-line-strong/80 bg-card/95 p-3 shadow-xl backdrop-blur select-none animate-in fade-in zoom-in-95 duration-150"
    >
      {/* Header: classic Vim logo + title + toggle Switch */}
      <div className="flex items-center justify-between pb-2 border-b border-line/60">
        <div className="flex items-center gap-1.5">
          <VimIcon size={16} className={enabled ? 'text-[#019833]' : 'text-ink-soft'} />
          <span className="text-[12px] font-semibold text-ink-strong tracking-wide">
            {t('Vim mode')}
          </span>
        </div>

        {/* Minimal modern Switch component */}
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          onClick={onToggle}
          className={`relative inline-flex h-4 w-8 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
            enabled ? 'bg-[#019833]' : 'bg-line-strong'
          }`}
          title={enabled ? t('Click to disable Vim mode') : t('Click to enable Vim mode')}
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
              enabled ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* Description copy */}
      <div className="py-2 text-[11px] leading-relaxed text-ink-faint">
        {enabled
          ? t('Active: full Normal, Insert, Visual, and more')
          : t('Inactive: standard modern editor cursor and keys')}
      </div>

      {/* Auto-switch IME: English input passes straight through in normal mode (otherwise forgetting to switch the IME leaves j/k/dd swallowed by word composition) */}
      <button
        type="button"
        onClick={() => setImeAuto(!imeAuto)}
        className="mt-1 flex w-full items-center justify-between border border-line px-2.5 py-1.5 text-[11.5px] font-medium text-ink-soft transition hover:border-seal/60 hover:bg-seal/10 hover:text-ink-strong cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          <Languages size={13} className={imeAuto ? 'text-seal' : 'text-ink-faint'} />
          <span>{t('Auto-switch input method')}</span>
        </span>
        <span className="font-mono text-[10px] text-ink-faint">{imeAuto ? 'ON' : 'OFF'}</span>
      </button>

      {/* Command reference entry: full key bindings and : colon commands cheat sheet (previously only the hidden :cheat back door existed, with no UI to find it) */}
      <button
        type="button"
        onClick={openVimPage}
        className="mt-1 flex w-full items-center justify-between border border-line px-2.5 py-1.5 text-[11.5px] font-medium text-ink-soft transition hover:border-seal/60 hover:bg-seal/10 hover:text-ink-strong cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          <BookOpen size={13} className="text-seal" />
          <span>{t('Command reference')}</span>
        </span>
        <span className="font-mono text-[10px] text-ink-faint">:cheat</span>
      </button>

      {/* Config file button */}
      <button
        type="button"
        disabled={openingConfig}
        onClick={handleOpen}
        className="mt-1 flex w-full items-center justify-between border border-line px-2.5 py-1.5 text-[11.5px] font-medium text-ink-soft transition hover:border-seal/60 hover:bg-seal/10 hover:text-ink-strong disabled:opacity-50 cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          <FileCode size={13} className="text-seal" />
          <span>{t('Config (.vimrc)')}</span>
        </span>
        <span className="font-mono text-[10px] text-ink-faint">~/.vimrc</span>
      </button>
    </div>
  )
}
