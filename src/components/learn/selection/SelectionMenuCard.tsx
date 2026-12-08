/**
 * 划词菜单卡片：文档页与 PDF 页共用的那一张（浏览器页在 guest 页面里，见 shared/webSelectionMenu）。
 *
 * 只负责「长什么样」：顶部选中文字预览 + 关闭、横排动作、就地展开的注解 / 询问输入区、了解结果。
 * 「点了做什么」由调用方通过 items / editor / result 传进来——两页的状态机不同，不在这里合并。
 */
import type { ReactNode, RefObject, TextareaHTMLAttributes } from 'react'
import { t } from '../../../i18n'
import { SELECTION_METRICS } from '../../../../shared/selectionMenuDefs'

/** 动作行按钮的统一口径：与注入脚本里的按钮同一尺寸 / 字号 */
export const SELECTION_ITEM_CLASS =
  'flex h-8 items-center gap-1.5 px-2 text-[11.5px] text-ink-soft transition hover:bg-seal/[0.07] hover:text-ink disabled:opacity-40'

/** 菜单里的图标：形状来自共享定义，尺寸与描边在这里统一 */
export function SelectionIcon({ paths, size = 13 }: { paths: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: paths }}
    />
  )
}

export interface SelectionMenuItem {
  key: string
  label: string
  title?: string
  icon: ReactNode
  disabled?: boolean
  /** 数字键；不传就按屏幕位置补一个（第几项就是几） */
  hotkey?: number
  /** 「了解」不在屏幕上时，「标记」借用的第二个键位（文档页既有行为） */
  hotkeyAlt?: number
  /** 已标记：用强调色勾出「取消标记」 */
  accent?: boolean
  onClick: () => void
}

export interface SelectionMenuEditor {
  value: string
  placeholder: string
  onChange: (value: string) => void
  /** Enter（非输入法合成态） */
  onEnter: () => void
  /** Esc */
  onEscape: () => void
  onSubmit: () => void
  onCancel: () => void
  submitLabel: string
  submitDisabled: boolean
  textareaRef?: RefObject<HTMLTextAreaElement | null>
  /** 打开就聚焦（文档页的「询问」由 useSelectionMenu 自己聚焦并 preventScroll，传 false） */
  autoFocus?: boolean
  /** 输入框额外属性（文档页要关自动填充） */
  textareaProps?: TextareaHTMLAttributes<HTMLTextAreaElement>
}

export interface SelectionMenuResult {
  body: ReactNode
  onBack: () => void
  onDone: () => void
}

interface Props {
  /** 选中文字（顶部预览，两行截断） */
  text: string
  onClose: () => void
  /** 卡片自身的进场 / 退场动画与宽度上限（定位放在调用方那层） */
  className?: string
  /** 动作行；与 editor / result 互斥 */
  items?: SelectionMenuItem[]
  /** 是否显示数字键提示（只有文档页真的挂了键盘监听；PDF 页没有，别写一个按了没反应的键） */
  showHotkeys?: boolean
  editor?: SelectionMenuEditor
  result?: SelectionMenuResult
  error?: string
}

/** 关闭那一枚 ×：不走图标库，两侧同形 */
function CloseIcon() {
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.4} aria-hidden="true">
      <path d="M2.4 2.4l7.2 7.2M9.6 2.4l-7.2 7.2" strokeLinecap="round" />
    </svg>
  )
}

export function SelectionMenuCard({
  text,
  onClose,
  className = '',
  items,
  showHotkeys = true,
  editor,
  result,
  error,
}: Props) {
  // 先把要进 JSX 的字段拆出来：ref 与 props 混在一个对象里时，
  // lint 的 react/refs 会把 `editor.value` 误判成「渲染期读 ref」
  const editorAutoFocus = editor ? editor.autoFocus !== false : true
  const editorRef = editor?.textareaRef
  const editorValue = editor?.value ?? ''
  const editorPlaceholder = editor?.placeholder ?? ''
  const editorSubmitDisabled = editor?.submitDisabled ?? true
  const editorSubmitLabel = editor?.submitLabel ?? ''
  const editorTextareaProps = editor?.textareaProps
  return (
    <div
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      style={{ width: SELECTION_METRICS.width, padding: SELECTION_METRICS.pad }}
      className={`rounded-lg border border-line-strong bg-card shadow-[0_12px_36px_rgba(31,27,23,0.24)] ${className}`}
    >
      {/* 顶部：选中文字预览 + 关闭。与浏览器页的注入菜单同一条头行 */}
      <div className="flex items-start gap-1 px-1.5 pb-1 pt-1">
        <p
          className="min-w-0 flex-1 line-clamp-2 leading-relaxed text-ink-faint"
          style={{ fontSize: SELECTION_METRICS.previewFont }}
        >
          {text}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="-mr-0.5 -mt-0.5 shrink-0 p-0.5 text-ink-faint transition hover:text-ink"
          title={t('关闭')}
        >
          <CloseIcon />
        </button>
      </div>

      {items && (
        <div className="flex items-center border-t border-line/60 pt-1">
          {items.map((item, i) => {
            // 屏幕第几项就是第几个数字键；显式给了 hotkey 的（标记 4）以它为准
            const hk = showHotkeys ? (item.hotkey ?? i + 1) : undefined
            return (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                data-hotkey={hk}
                {...(hk && item.hotkeyAlt ? { 'data-hotkey-alt': item.hotkeyAlt } : {})}
                title={item.title ? (hk ? t('{0}（按 {1}）', item.title, hk) : item.title) : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={item.onClick}
                disabled={item.disabled}
                className={`${SELECTION_ITEM_CLASS} ${item.accent ? 'text-seal-deep' : ''}`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            )
          })}
        </div>
      )}

      {editor && (
        <div
          className="border-t border-line/60"
          style={{ padding: SELECTION_METRICS.editorPaddingY }}
        >
          <textarea
            ref={editorRef}
            autoFocus={editorAutoFocus}
            value={editorValue}
            rows={3}
            placeholder={editorPlaceholder}
            onChange={(e) => editor.onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                editor.onEnter()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                editor.onEscape()
              }
            }}
            style={{
              fontSize: SELECTION_METRICS.bodyFont,
              padding: `${SELECTION_METRICS.editorPaddingY}px ${SELECTION_METRICS.editorPaddingX}px`,
            }}
            className="w-full resize-none border border-line bg-paper/60 leading-relaxed text-ink outline-none focus:border-seal"
            {...editorTextareaProps}
          />
          <div className="mt-1.5 flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={editor.onCancel}
              style={{
                height: SELECTION_METRICS.editorActionHeight,
                padding: `0 ${SELECTION_METRICS.editorPaddingX}px`,
                fontSize: SELECTION_METRICS.itemFont,
              }}
              className="text-ink-faint transition hover:text-ink"
            >
              {t('返回')}
            </button>
            <button
              type="button"
              onClick={editor.onSubmit}
              disabled={editorSubmitDisabled}
              style={{
                height: SELECTION_METRICS.editorActionHeight,
                padding: `0 ${SELECTION_METRICS.editorPaddingX + 2}px`,
                fontSize: SELECTION_METRICS.itemFont,
              }}
              className="bg-seal font-medium text-white transition hover:bg-seal-deep disabled:opacity-40"
            >
              {editorSubmitLabel}
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="border-t border-line/60 px-2 py-2">
          <div
            className="max-h-[260px] overflow-y-auto whitespace-pre-wrap leading-relaxed text-ink"
            style={{ fontSize: SELECTION_METRICS.bodyFont }}
          >
            {result.body}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <button
              type="button"
              onClick={result.onBack}
              className="h-7 px-1.5 text-[11px] text-ink-faint transition hover:text-ink"
            >
              {t('返回')}
            </button>
            <button
              type="button"
              onClick={result.onDone}
              className="h-7 px-2 text-[11px] text-ink-soft transition hover:text-ink"
            >
              {t('知道了')}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="border-t border-warn-deep/30 px-2 py-1.5 text-[11px] leading-relaxed text-warn-deep">{error}</p>
      )}
    </div>
  )
}
