/**
 * 这个文件负责什么：划词之后弹出来的那一条菜单——它有哪几项、数字键怎么标、注解/询问态的输入框
 * 长什么样，以及它在视口里怎么摆（位置由 note/useSelectionMenu 量好后写进 style）。
 *
 * 视觉口径与 PDF 页签的划词菜单一致：顶部一行选中文字预览 + 关闭，下面横排图标动作；
 * 「注解」「询问」就在这张卡里就地展开，不再另开底部大弹窗。
 *
 * 动作本身**不在这里**：菜单只报「点了哪一项」（runAction），真正做什么收在上层那一个
 * switch 里——它们要读 ref、要改状态，散在数组里既不好读，也会让「渲染」与「做事」
 * 两份东西各走各的。
 */
import { Fragment, type ReactNode, type RefObject } from 'react'
import { Highlighter, Send, StickyNote, TextSearch, X } from 'lucide-react'
import { NO_AUTOFILL } from '../../../lib/autofill'
import { t } from '../../../i18n'

export interface SelectionMenu {
  /** 选区上下边界（视口坐标），用于把菜单贴在选区下沿 / 上沿 */
  anchorTop: number
  anchorBottom: number
  /** 选区左沿（视口坐标）：菜单和 PDF / 网页页签一样贴着选区出现 */
  anchorLeft: number
  /** 鼠标松开时的落点（视口坐标）：只留给注解弹窗定位，不再决定菜单摆哪一侧 */
  caretX: number
  caretY: number
  /** 选中的渲染态文字（原样的选区文字，给节点标题与 AI 看） */
  text: string
  /**
   * 注解词条：按选区的 DOM 重新取一遍（见 lib/annotation 的 selectionTerm）。
   * 与 text 分开是因为跨元素选择时 selection.toString() 会把公式的排版字符、
   * 块与块之间的换行也带进来，拿它当词条存下去就永远匹配不上正文。
   */
  term: string
  /**
   * 这次选中的是词条在正文里的第几次出现（从 0 起）。
   * 同一个词一段话里出现好几回时，只有记下这个序号，注解才会标在用户划的那一处。
   */
  occurrence: number
  /** 是否可给「了解」：非空且不超过 1000 字（句读不再挡住整段解释） */
  concept: boolean
  /** 选区映射回 Markdown 源文的字符区间；映射失败为 null */
  loc: { start: number; end: number } | null
  /** 选区是否包含或相交了既有标记 */
  hasMark?: boolean
}

/** 选中文字菜单的一项。数组顺序 = 显示顺序 = 数字键 1..n（见组件里的 actions） */
export interface MenuAction {
  key: 'understand' | 'note' | 'ask' | 'mark'
  hotkey?: number
  label: string
  icon: ReactNode
  /** 原生 title：每一项说清它做什么（动作在组件的 runAction 里，见那里的说明） */
  title: string
  disabled?: boolean
}

interface Props {
  /** 这一条菜单对应的选区；为 null 时不渲染（保留它，退场动画那一帧才不会读 null 崩掉） */
  menu: SelectionMenu | null
  /** 这份文档还在等导师写：此刻让它解释一个词，读到的是半篇 */
  pending: boolean
  /** 菜单容器：定位要量它的尺寸，数字键要按 [data-hotkey] 找按钮 */
  menuRef: RefObject<HTMLDivElement | null>
  /** 询问态的输入框（聚焦时要 preventScroll，见 note/useSelectionMenu） */
  inputRef: RefObject<HTMLTextAreaElement | null>
  /** 注解态的输入框 */
  noteRef: RefObject<HTMLTextAreaElement | null>
  asking: boolean
  question: string
  setQuestion: (value: string) => void
  setAsking: (asking: boolean) => void
  /** 注解态：与 PDF 一样在这张卡里就地展开 */
  noting: boolean
  note: string
  setNote: (value: string) => void
  setNoting: (noting: boolean) => void
  /** 已存在同词条注解时的正文：打开注解态先预填，保存即覆盖 */
  existingNote?: string
  /** 保存就地写的注解；返回 false 表示没存成（菜单留在原地） */
  onSaveNote: (body: string) => boolean
  /** 是否正在播退场动画（由上层那只 usePresence 管） */
  menuClosing: boolean
  /** 点某一项：动作表收在上层（见文件头） */
  runAction: (key: MenuAction['key']) => void
  /** 询问态里回车/点发送 */
  submitAsk: () => void
  /** 关闭菜单（与 PDF 菜单右上角的 × 同一动作） */
  onClose: () => void
}

/** 原生 title 只放摘要：整段 1000 字塞进 title 会变成一条又长又难读的浮条 */
function titlePreview(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 40 ? `${flat.slice(0, 40)}…` : flat
}

/** 与 PDF 划词菜单同一个按钮口径：横排图标 + 文字，高 32，直角小圆角 */
const ITEM =
  'flex h-8 items-center gap-1.5 px-2 text-[11.5px] text-ink-soft transition hover:bg-seal/[0.07] hover:text-ink disabled:opacity-40'

/** 划词菜单本体：fixed 定位的一条浮层，位置由上层量好写进 style */
export function SelectionMenuPopup({
  menu,
  pending,
  menuRef,
  inputRef,
  noteRef,
  asking,
  question,
  setQuestion,
  setAsking,
  noting,
  note,
  setNote,
  setNoting,
  existingNote,
  onSaveNote,
  menuClosing,
  runAction,
  submitAsk,
  onClose,
}: Props) {
  /* ---------- 菜单项：渲染与数字键共用这一份 ---------- */

  /**
   * 菜单项。**一份数据两处用**：JSX 按它渲染，数字键按它触发（见上层监听）——
   * 分成两处写的话，加一项就会漏一处：要么屏幕上多一行按不动，要么按了数字没反应。
   * 数组顺序就是显示顺序，也就是 1..n。
   */
  const actions: MenuAction[] = menu
    ? [
        ...(menu.concept
          ? ([
              {
                key: 'understand',
                label: t('了解'),
                icon: <TextSearch size={13} />,
                title: t('了解「{0}」：用轻量模型就地解释，不启动 agent', titlePreview(menu.text)),
                // 这份文档还在等导师写：此刻让它解释一个词，读到的是半篇
                disabled: pending,
              },
            ] satisfies MenuAction[])
          : []),
        {
          key: 'note',
          label: t('注解'),
          icon: <StickyNote size={13} />,
          title: t('为选中的这段文字写一条自己的注解（支持 Markdown，可修改/删除）'),
        },
        {
          key: 'ask',
          label: t('询问'),
          icon: <Send size={13} />,
          title: t('就选中的这段内容向 AI 提问'),
        },
        {
          key: 'mark',
          label: menu.hasMark ? t('取消标记') : t('标记'),
          icon: <Highlighter size={13} />,
          title: menu.hasMark
            ? t('取消选区内已有的标记（快捷键 4）')
            : t('标记选中文本（高亮马克笔标记，无需输入文字，快捷键 4）'),
          hotkey: 4,
        },
      ]
    : []

  // 没有选区就没有这条菜单（退场动画那一帧 menu 还在，所以它照常渲染）
  if (!menu) return null

  const openNote = () => {
    setAsking(false)
    setNoting(true)
    setNote(existingNote ?? '')
  }

  const saveNote = () => {
    if (!note.trim()) return
    onSaveNote(note.trim())
  }

  return (
    <div
      ref={menuRef}
      // 位置由 useSelectionMenu 量完文档列与自身尺寸后写进 style；初值先移出视口，
      // 避免进场那一帧从屏幕左上角跳过来。
      style={{ left: -9999, top: -9999 }}
      className="fixed z-30"
    >
      {/*
        动画放在内层：外层用内联 left / top 定位，动画的 fill-mode
        会把 transform 定格成 none，套在外层会吃掉进场位移。
      */}
      <div
        className={`w-[292px] max-w-[calc(100vw-24px)] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)] ${
          menuClosing ? 'moji-out' : 'moji-in-soft'
        }`}
      >
        {/* 顶部：选中文字预览 + 关闭。与 PDF 划词菜单同一条头行。 */}
        <div className="flex items-start gap-1 px-1.5 pb-1 pt-1">
          <p className="min-w-0 flex-1 line-clamp-2 text-[10.5px] leading-relaxed text-ink-faint">
            {menu.text}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="-mr-0.5 -mt-0.5 shrink-0 p-0.5 text-ink-faint transition hover:text-ink"
            title={t('关闭')}
          >
            <X size={12} />
          </button>
        </div>

        {noting ? (
          <div className="border-t border-line/60 p-1.5">
            <textarea
              ref={noteRef}
              autoFocus
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  saveNote()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setNoting(false)
                  setNote('')
                }
              }}
              rows={3}
              placeholder={t('写一条注解，Enter 保存')}
              className="w-full resize-none border border-line bg-paper/60 px-2 py-1.5 text-[12px] leading-relaxed text-ink outline-none focus:border-seal"
              {...NO_AUTOFILL}
            />
            <div className="mt-1.5 flex items-center justify-end gap-1">
              <button
                type="button"
                onClick={() => {
                  setNoting(false)
                  setNote('')
                }}
                className="h-7 px-2 text-[11.5px] text-ink-faint transition hover:text-ink"
              >
                {t('返回')}
              </button>
              <button
                type="button"
                onClick={saveNote}
                disabled={!note.trim()}
                className="h-7 bg-seal px-2.5 text-[11.5px] font-medium text-white transition hover:bg-seal-deep disabled:opacity-40"
              >
                {t('保存')}
              </button>
            </div>
          </div>
        ) : asking ? (
          <div className="border-t border-line/60 p-1.5">
            <textarea
              ref={inputRef}
              autoFocus
              value={question}
              {...NO_AUTOFILL}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  submitAsk()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setAsking(false)
                  setQuestion('')
                }
              }}
              rows={3}
              placeholder={t('就这段内容问点什么，Enter 发送')}
              className="w-full resize-none border border-line bg-paper/60 px-2 py-1.5 text-[12px] leading-relaxed text-ink outline-none focus:border-seal"
            />
            <div className="mt-1.5 flex items-center justify-end gap-1">
              <button
                type="button"
                onClick={() => {
                  setAsking(false)
                  setQuestion('')
                }}
                className="h-7 px-2 text-[11.5px] text-ink-faint transition hover:text-ink"
              >
                {t('返回')}
              </button>
              <button
                type="button"
                onClick={submitAsk}
                disabled={!question.trim()}
                className="h-7 bg-seal px-2.5 text-[11.5px] font-medium text-white transition hover:bg-seal-deep disabled:opacity-40"
              >
                {t('发送')}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center border-t border-line/60 pt-1">
            {actions.map((it, i) => {
              const hk = it.hotkey ?? (i + 1)
              return (
                <Fragment key={it.key}>
                  <button
                    type="button"
                    // data-hotkey：数字键按它找按钮（见 note/useSelectionMenu），屏幕上第几项就是几
                    data-hotkey={hk}
                    {...(!menu.concept && it.key === 'mark' ? { 'data-hotkey-alt': 3 } : {})}
                    title={t('{0}（按 {1}）', it.title, hk)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      if (it.key === 'note') {
                        openNote()
                        return
                      }
                      if (it.key === 'ask') {
                        setNoting(false)
                        setAsking(true)
                        return
                      }
                      runAction(it.key)
                    }}
                    disabled={it.disabled}
                    className={ITEM}
                  >
                    {it.icon}
                    <span>{it.label}</span>
                  </button>
                </Fragment>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
