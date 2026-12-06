/**
 * 这个文件负责什么：划词之后弹出来的那一条菜单——它有哪几项、数字键怎么标、询问态的输入框
 * 长什么样，以及它在视口里怎么摆（位置由 note/useSelectionMenu 量好后写进 style）。
 *
 * 动作本身**不在这里**：菜单只报「点了哪一项」（runAction），真正做什么收在上层那一个
 * switch 里——它们要读 ref、要改状态，散在数组里既不好读，也会让「渲染」与「做事」
 * 两份东西各走各的。
 */
import { Fragment, type ReactNode, type RefObject } from 'react'
import { Highlighter, Send, StickyNote, TextSearch } from 'lucide-react'
import { NO_AUTOFILL } from '../../../lib/autofill'
import { t } from '../../../i18n'

export interface SelectionMenu {
  /** 选区上下边界（视口坐标），用于竖向摆放时与选区顶对齐 */
  anchorTop: number
  anchorBottom: number
  /** 鼠标松开时的落点（视口坐标）：决定菜单摆哪一侧，也用来给注解弹窗定位 */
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
  inputRef: RefObject<HTMLInputElement | null>
  asking: boolean
  question: string
  setQuestion: (value: string) => void
  setAsking: (asking: boolean) => void
  /** 是否正在播退场动画（由上层那只 usePresence 管） */
  menuClosing: boolean
  /** 点某一项：动作表收在上层（见文件头） */
  runAction: (key: MenuAction['key']) => void
  /** 询问态里回车/点发送 */
  submitAsk: () => void
}

/** 原生 title 只放摘要：整段 1000 字塞进 title 会变成一条又长又难读的浮条 */
function titlePreview(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 40 ? `${flat.slice(0, 40)}…` : flat
}

/** 划词菜单本体：fixed 定位的一条浮层，位置由上层量好写进 style */
export function SelectionMenuPopup({
  menu,
  pending,
  menuRef,
  inputRef,
  asking,
  question,
  setQuestion,
  setAsking,
  menuClosing,
  runAction,
  submitAsk,
}: Props) {
  /* ---------- 菜单项：渲染与数字键共用这一份 ---------- */

  /**
   * 菜单项。**一份数据两处用**：JSX 按它渲染，数字键按它触发（见下面那个监听）——
   * 分成两处写的话，加一项就会漏一处：要么屏幕上多一行按不动，要么按了数字没反应。
   * 数组顺序就是显示顺序，也就是 1..n。
   *
   * 「了解」对术语与段落都开放：术语给一两句话，段落给更完整的一段解释；
   * 「注解」与「询问」对任何选区都出现——尤其是「注解」：
   * 用户选中一段话往往正是想为它记点什么。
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
          icon: <StickyNote size={12} />,
          title: t('为选中的这段文字写一条自己的注解（支持 Markdown，可修改/删除）'),
        },
        {
          key: 'ask',
          label: t('询问'),
          icon: <Send size={12} />,
          title: t('就选中的这段内容向 AI 提问'),
        },
        {
          key: 'mark',
          label: menu.hasMark ? t('取消标记') : t('标记'),
          icon: <Highlighter size={12} />,
          title: menu.hasMark
            ? t('取消选区内已有的标记（快捷键 4）')
            : t('标记选中文本（高亮马克笔标记，无需输入文字，快捷键 4）'),
          hotkey: 4,
        },
      ]
    : []

  // 没有选区就没有这条菜单（退场动画那一帧 menu 还在，所以它照常渲染）
  if (!menu) return null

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
        className={`flex flex-col items-stretch gap-0.5 rounded-lg border border-line-strong bg-card p-1 shadow-[0_8px_28px_rgba(31,27,23,0.16)] ${
          menuClosing ? 'moji-out' : 'moji-in-soft'
        }`}
      >
        {asking ? (
          <div className="flex w-[280px] max-w-[calc(100vw-24px)] items-center gap-1 px-0.5">
            <input
              ref={inputRef}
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
              placeholder={t('输入你的疑问，回车发送')}
              className="min-w-0 flex-1 rounded-md border border-line bg-paper-deep/50 px-2 py-1.5 text-[12px] text-ink outline-none transition placeholder:text-ink-faint focus:border-seal/50"
            />
            <button
              type="button"
              title={t('发送（回车）')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={submitAsk}
              disabled={!question.trim()}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-soft transition hover:bg-seal/10 hover:text-seal-deep disabled:pointer-events-none disabled:opacity-40"
            >
              <Send size={13} />
            </button>
          </div>
        ) : (
          <>
            {/* 每一项右侧那个小数字就是它的快捷键（见上面的数字键监听） */}
            {actions.map((it, i) => {
              const hk = it.hotkey ?? (i + 1)
              return (
                <Fragment key={it.key}>
                  {i > 0 && <span className="h-px w-full bg-line/70" />}
                  <button
                    type="button"
                    // data-hotkey：数字键按它找按钮（见上面那个监听），屏幕上第几项就是几
                    data-hotkey={hk}
                    {...(!menu.concept && it.key === 'mark' ? { 'data-hotkey-alt': 3 } : {})}
                    title={t('{0}（按 {1}）', it.title, hk)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => runAction(it.key)}
                    disabled={it.disabled}
                    className="flex w-full items-center justify-start gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] font-medium text-ink transition hover:bg-seal/10 hover:text-seal-deep disabled:pointer-events-none disabled:opacity-50"
                  >
                    {it.icon}
                    <span className="flex-1">{it.label}</span>
                    <span className="text-[10px] font-normal tabular-nums text-ink-faint">
                      {hk}
                    </span>
                  </button>
                </Fragment>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}
