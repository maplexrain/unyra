/**
 * 输入框左下角那颗「+」以及它弹出来的单层菜单。
 *
 * 这里只负责画；展开 / 退场、点别处与 Esc 的收起在 usePlusMenu.tsx。
 * 菜单只剩「文件」一项：图片走粘贴 / 拖拽，对话历史等旧入口已清理。
 */

import { Paperclip, Plus } from 'lucide-react'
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
}: {
  /** 要不要渲染：收起后先播退场动画，播完才由 usePresence 置 false */
  menuMounted: boolean
  /** 正在播退场动画（那时断掉指针事件） */
  menuClosing: boolean
  /** 逻辑上的展开状态（那颗「+」的 aria-expanded 与高亮都看它） */
  menuOpen: boolean
  panelMount: (el: HTMLDivElement | null) => void
  buttonMount: (el: HTMLButtonElement | null) => void
  /** 那颗「+」：开了就收起，没开就打开 */
  toggle: () => void
  /** 那颗「+」按钮上的高亮类 */
  plusButtonClass: string
  /** 唯一一项：走系统对话框挑附件（由 useComposer 提供） */
  onAttach: () => void
}) {
  return (
    <>
      {menuMounted && (
        <div
          ref={panelMount}
          role="menu"
          className={
            'absolute bottom-full left-0 z-30 mb-2 w-[220px] overflow-hidden rounded-2xl border border-line-strong bg-card/95 backdrop-blur-xl shadow-[0_16px_48px_rgba(0,0,0,0.18)] ' +
            // 收起时断掉指针事件：免得点到一颗正在消失的菜单项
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
                // 先关菜单再开系统对话框：对话框是原生模态，菜单不该压在上面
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
          </div>
        </div>
      )}

      {/*
        左下角那颗「+」：点开在输入框**上方**弹出一块菜单（绝对定位，不占位）。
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
