/**
 * 输入框左下角那颗「+」以及它弹出来的单层菜单。
 *
 * 这里只负责画；展开 / 退场、点别处与 Esc 的收起在 usePlusMenu.tsx。
 * 菜单两项：文件、压缩上下文。图片走粘贴 / 拖拽，其余旧入口已清理。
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
  /** 文件入口：走系统对话框挑附件（由 useComposer 提供） */
  onAttach: () => void
  /** 「压缩」：把当前对话压成一份任务状态快照（agent 空闲时才可用） */
  onCompact: () => void
  /** agent 正在回答 / 有 work 在跑，压缩入口置灰 */
  compactDisabled?: boolean
  /** 正在压缩：文案换成「压缩中…」 */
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
