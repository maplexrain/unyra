/**
 * The '+' at the bottom-left of the composer and the single-level menu it pops up.
 *
 * This component only draws it; open / exit and close-on-outside-click / Esc live in
 * usePlusMenu.ts. Two menu items: file, compress context. Images go through paste / drag; other
 * old entries were cleaned up.
 */

import { Archive, Paperclip, Plus } from 'lucide-react'
import { t } from '../../../i18n'

export function PlusMenu({
  menuMounted,
  menuClosing,
  menuOpen,
  panelMount,
  buttonMount,
  toggle,
  plusButtonClass,
  onAttach,
  onCompact,
  compactDisabled = false,
  compacting = false,
}: {
  /** Whether to render: after collapse the exit animation plays first, and only afterward does usePresence set false */
  menuMounted: boolean
  /** Exit animation playing (pointer events cut then) */
  menuClosing: boolean
  /** Logical open state (the '+' aria-expanded and highlight both read this) */
  menuOpen: boolean
  panelMount: (el: HTMLDivElement | null) => void
  buttonMount: (el: HTMLButtonElement | null) => void
  /** The '+': closes if open, opens if closed */
  toggle: () => void
  /** Highlight class on the '+' button */
  plusButtonClass: string
  /** File entry: pick attachment via the system dialog (provided by useComposer) */
  onAttach: () => void
  /** 'Compress': turn the current conversation into a task-state snapshot (available only when the agent is idle) */
  onCompact: () => void
  /** Agent answering / work running: the compress entry is greyed out */
  compactDisabled?: boolean
  /** Compressing: label changes to 'Compressing…' */
  compacting?: boolean
}) {
  return (
    <>
      {menuMounted && (
        <div
          ref={panelMount}
          role="menu"
          className={
            'absolute bottom-full left-0 z-30 mb-2 w-[220px] overflow-hidden rounded-2xl border border-line-strong bg-card/95 backdrop-blur-xl shadow-[0_16px_48px_rgba(0,0,0,0.18)] ' +
            // Cut pointer events on collapse: avoid clicking a menu item that is disappearing
            (menuClosing ? 'moji-bloom-up-out pointer-events-none' : 'moji-bloom-up-in')
          }
        >
          <div className="flex items-center justify-between border-b border-line bg-paper-deep/75 px-3 py-2 text-[11.5px]">
            <span className="font-semibold text-ink-strong">{t('更多选项')}</span>
            <span className="flex items-center gap-1 text-[10px] text-ink-faint">
              <kbd className="rounded bg-line/60 px-1 py-0.5 font-mono text-[9.5px]">Esc</kbd>
              <span>{t('收起')}</span>
            </span>
          </div>
          <div className="p-1.5">
            <button
              type="button"
              role="menuitem"
              title={t('把文件发给导师看（也可以直接拖进来）')}
              onClick={() => {
                // Close the menu before opening the system dialog: the dialog is a native modal, the menu should not sit on top of it
                toggle()
                onAttach()
              }}
              className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition hover:bg-line/50"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                <Paperclip size={14} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-ink-strong">{t('文件')}</span>
                <span className="block truncate text-[10.5px] text-ink-faint">{t('把文件发给导师看（也可以直接拖进来）')}</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              title={
                compactDisabled
                  ? t('等当前任务结束、work 空闲后才能压缩')
                  : t('把前面的对话压成一份任务状态快照')
              }
              disabled={compactDisabled || compacting}
              onClick={() => {
                toggle()
                onCompact()
              }}
              className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition hover:bg-line/50 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300">
                <Archive size={14} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-ink-strong">
                  {compacting ? t('压缩中…') : t('压缩')}
                </span>
                <span className="block truncate text-[10.5px] text-ink-faint">
                  {compactDisabled ? t('等当前任务结束、work 空闲后才能压缩') : t('把前面的对话压成任务状态快照')}
                </span>
              </span>
            </button>
          </div>
        </div>
      )}

      {/*
        The '+' at the bottom-left: clicking pops a menu **above** the composer (absolute positioning, no space taken).
      */}
      <button
        type="button"
        ref={buttonMount}
        title={t('更多')}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={toggle}
        className={plusButtonClass}
      >
        <Plus size={16} />
      </button>
    </>
  )
}
