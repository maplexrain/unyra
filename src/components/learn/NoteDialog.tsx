import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { StickyNote, Trash2, X } from 'lucide-react'
import type { AnnotationStyle } from '../../learn/types'
import { NO_AUTOFILL } from '../../lib/autofill'
import { useLeaving } from '../../lib/presence'
import { useEscapeKey } from '../../lib/useEscape'
import { t } from '../../i18n'

interface Props {
  /** 被注解的词，显示在标题里 */
  term: string
  /** 已有内容（修改时传入；新建为空串） */
  initial: string
  /** 旧注解可能带样式：保留原样，不在输入框里提供设置入口 */
  initialStyle?: AnnotationStyle
  /** 是否处于修改模式（决定标题与按钮文案） */
  editing: boolean
  /** 返回 false 表示没存成（父组件会拦下，例如词条已不在正文里）：输入区留在原地 */
  onSubmit: (body: string, style: AnnotationStyle | undefined) => boolean | void
  onCancel: () => void
  /** 修改模式下可直接删除该注解 */
  onDelete?: () => void
  /** 选区松开时的光标落点（视口坐标）；弹窗从这里右下角弹出并做边缘避让 */
  anchor?: { x: number; y: number }
}

const EXIT_MS = 180

/**
 * 注解输入框：只留标题、正文和保存动作。
 * 文字效果菜单已移除；旧注解已有的样式会原样带回，不在窗口里改。
 */
export default function NoteDialog({
  term,
  initial,
  initialStyle,
  editing,
  onSubmit,
  onCancel,
  onDelete,
  anchor,
}: Props) {
  const { leaving, close, leaveThen } = useLeaving(onCancel, EXIT_MS)
  const [value, setValue] = useState(initial)
  /*
   * 样式只作为旧数据透传：没有设置菜单，就不该在保存时把用户原来的样式洗掉。
   * 这里没有 setStyle，注释窗口本身不再产生新的样式。
   */
  const style = initialStyle ?? {}
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)

  /*
   * 弹窗贴着落点右下角出现；右边/下边放不下就整体往左/往上推，保证不裁切、
   * 不被视口边缘压变形。没有落点（如悬浮注解的「修改」、Vim 命令打开）时
   * 退回视口右下角，仍然是「从右下角弹出」而不是从文档底部顶出来。
   */
  useLayoutEffect(() => {
    const el = popRef.current
    if (!el) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const w = el.offsetWidth
    const h = el.offsetHeight
    const ax = anchor?.x ?? vw - 24
    const ay = anchor?.y ?? vh - 24
    let left = ax + 8
    let top = ay + 8
    if (left + w > vw - 12) left = vw - w - 12
    if (top + h > vh - 12) top = vh - h - 12
    left = Math.max(12, left)
    top = Math.max(12, top)
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [anchor?.x, anchor?.y])

  // 聚焦输入框并将光标置于末尾
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  useEscapeKey(close)

  const canSubmit = value.trim().length > 0
  const submit = () => {
    if (!canSubmit || leaving) return
    leaveThen(() => onSubmit(value.trim(), Object.keys(style).length ? style : undefined))
  }

  return (
    <div
      ref={popRef}
      style={{ left: -9999, top: -9999 }}
      className={`no-print fixed z-40 w-[min(520px,calc(100vw-24px))] transition-all duration-200 ease-out ${
        leaving ? 'pointer-events-none translate-y-2 opacity-0' : 'translate-y-0 opacity-100'
      }`}
    >
      <div
        role="dialog"
        aria-label={t('注解：{0}', term)}
        className="relative flex max-h-[calc(100vh-24px)] w-full flex-col overflow-y-auto rounded-2xl border border-line-strong/60 bg-[color-mix(in_srgb,var(--color-card,#1a1b26)_95%,transparent)] shadow-[0_20px_50px_rgba(0,0,0,0.28),0_0_0_1px_rgba(255,255,255,0.06)] backdrop-blur-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-line/40 px-4 pb-2.5 pt-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-seal/12 text-seal ring-1 ring-seal/20">
              <StickyNote size={13} />
            </span>
            <h2 className="whitespace-nowrap text-[13px] font-semibold tracking-tight text-ink">
              {editing ? t('修改注解') : t('添加注解')}
            </h2>
            <span
              className="max-w-[220px] truncate rounded-full border border-seal/20 bg-seal/10 px-2 py-0.5 text-[11px] font-medium text-seal"
              title={term}
            >
              {term}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {editing && onDelete && (
              <button
                type="button"
                onClick={() => leaveThen(onDelete)}
                className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] text-rose-500/90 transition hover:bg-rose-500/10 hover:text-rose-500"
              >
                <Trash2 size={12} />
                <span>{t('删除')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={close}
              className="rounded-lg px-2.5 py-1 text-[12px] text-ink-soft transition hover:bg-line/50 hover:text-ink"
            >
              {t('取消')}
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              className="rounded-lg bg-seal px-3.5 py-1 text-[12px] font-medium text-white shadow-sm transition hover:brightness-105 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
            >
              {editing ? t('保存') : t('添加')}
            </button>
            <button
              type="button"
              title={t('关闭（Esc）')}
              onClick={close}
              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/60 hover:text-ink"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="px-4 pb-3 pt-2.5">
          <textarea
            ref={areaRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                submit()
              }
            }}
            rows={5}
            placeholder={t('写下你的批注与思考…支持 Markdown 语法与 $LaTeX$ 公式')}
            className="w-full resize-none rounded-xl border border-line/60 bg-paper/60 px-3 py-2.5 text-[13px] leading-relaxed text-ink outline-none transition placeholder:text-ink-faint focus:border-seal/60 focus:bg-paper/90 focus:ring-2 focus:ring-seal/15"
            {...NO_AUTOFILL}
          />
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-ink-faint">
            <span>{t('Ctrl+Enter 保存')}</span>
            <span>{t('Esc 关闭')}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
