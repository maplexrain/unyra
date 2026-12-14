/**
 * 这个文件负责什么：划词之后弹出来的那一条菜单——它有哪几项、数字键怎么标、注解输入框
 * 长什么样，以及它在视口里怎么摆（位置由 surface/useSurfaceSelection 量好后写进 style）。
 *
 * 视觉口径与 PDF 页签的划词菜单一致：顶部一行选中文字预览 + 关闭，下面横排图标动作；
 * 「注解」就在这张卡里就地展开，不再另开底部大弹窗。
 *
 * 动作本身**不在这里**：菜单只报「点了哪一项」（runAction），真正做什么收在上层那一个
 * switch 里——它们要读 ref、要改状态，散在数组里既不好读，也会让「渲染」与「做事」
 * 两份东西各走各的。
 */
import { type ReactNode, type RefObject } from 'react'
import type { SurfaceSelection } from '../../../lib/contentSurface'
import { NO_AUTOFILL } from '../../../lib/autofill'
import { t } from '../../../i18n'
import { builtinSelectionItems } from '../../../../shared/selectionMenuDefs'
import { SelectionIcon, SelectionMenuCard, type SelectionMenuItem } from '../selection/SelectionMenuCard'

/**
 * 文档页的划词菜单数据就是内容渲染显示层给出的那一次选区（见 lib/contentSurface 的
 * SurfaceSelection）：区间、词条、既有标注全在那一份里，这里不再另立一套字段。
 */
export type SelectionMenu = SurfaceSelection

/** 选中文字菜单的一项。数组顺序 = 显示顺序 = 数字键 1..n（见组件里的 actions） */
export interface MenuAction {
  key: 'understand' | 'note' | 'mark'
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
  /**
   * 这一页有没有接「了解」：没接就不画这一项（画了点了没反应，比不画更糟）。
   * 缺省 true，保持 PDF / 网页这类已有自己动作的旧调用方行为不变。
   */
  canUnderstand?: boolean
  /** 菜单容器：定位要量它的尺寸，数字键要按 [data-hotkey] 找按钮 */
  menuRef: RefObject<HTMLDivElement | null>
  /** 注解态的输入框 */
  noteRef: RefObject<HTMLTextAreaElement | null>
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
  /** 关闭菜单（与 PDF 菜单右上角的 × 同一动作） */
  onClose: () => void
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
  canUnderstand = true,
  menuRef,
  noteRef,
  noting,
  note,
  setNote,
  setNoting,
  existingNote,
  onSaveNote,
  menuClosing,
  runAction,
  onClose,
}: Props) {
  /* ---------- 菜单项：渲染与数字键共用这一份 ---------- */

  // 没有选区就没有这条菜单（退场动画那一帧 menu 还在，所以它照常渲染）
  if (!menu) return null

  // 收窄落进常量：菜单项要在 onClick 闭包里读它，而参数绑定在闭包里不保留收窄
  const m = menu

  const openNote = () => {
    setNoting(true)
    setNote(existingNote ?? '')
  }

  const saveNote = () => {
    if (!note.trim()) return
    onSaveNote(note.trim())
  }

  /**
   * 菜单项按共享定义生成（shared/selectionMenuDefs）：顺序、热键、图标形状只在那里写一次，
   * 文档页 / PDF 页 / 浏览器页三处渲染器都从同一份取，这里只补「文案」与「点了做什么」。
   * **一份数据两处用**：JSX 按它渲染，数字键按 data-hotkey 触发（见 surface/useSurfaceSelection）。
   */
  const hasUnderstandItem = m.concept && canUnderstand
  const items: SelectionMenuItem[] = builtinSelectionItems({ understand: hasUnderstandItem }).map((def) => ({
    key: def.key,
    label: def.key === 'mark' && m.hasMark ? t(def.labelMarked ?? def.label) : t(def.label),
    title:
      def.key === 'understand'
        ? t('了解「{0}」：用轻量模型就地解释，不启动 agent', titlePreview(m.text))
        : def.key === 'note'
          ? t('为选中的这段文字写一条自己的注解（支持 Markdown，可修改/删除）')
          : m.hasMark
            ? t('取消选区内已有的标记')
            : t('标记选中文本（高亮马克笔标记，无需输入文字）'),
    icon: <SelectionIcon paths={def.paths} />,
    // 这份文档还在等导师写：此刻让它解释一个词，读到的是半篇
    disabled: def.key === 'understand' ? pending : false,
    // 了解不在屏幕上时，标记直接借它的键位；整行按屏幕位置连续编号
    hotkey: def.key === 'mark' ? (hasUnderstandItem ? def.hotkey : def.hotkey - 1) : undefined,
    onClick: () => {
      if (def.key === 'note') {
        openNote()
        return
      }
      runAction(def.key)
    },
  }))

  return (
    <div
      ref={menuRef}
      // 位置由 surface/useSurfaceSelection 量完文档列与自身尺寸后写进 style；初值先移出视口，
      // 避免进场那一帧从屏幕左上角跳过来。
      style={{ left: -9999, top: -9999 }}
      className="fixed z-30"
    >
      {/*
        动画放在内层：外层用内联 left / top 定位，动画的 fill-mode
        会把 transform 定格成 none，套在外层会吃掉进场位移。
      */}
      <SelectionMenuCard
        text={menu.text}
        onClose={onClose}
        className={`max-w-[calc(100vw-24px)] ${menuClosing ? 'moji-out' : 'moji-in-soft'}`}
        // 两种形态互斥：注解输入态与动作行不会同时出现
        items={noting ? undefined : items}
        editor={
          noting
            ? {
                value: note,
                placeholder: t('写一条注解，Enter 保存'),
                onChange: setNote,
                onEnter: saveNote,
                onEscape: () => {
                  setNoting(false)
                  setNote('')
                },
                onSubmit: saveNote,
                onCancel: () => {
                  setNoting(false)
                  setNote('')
                },
                submitLabel: t('保存'),
                submitDisabled: !note.trim(),
                textareaRef: noteRef,
                textareaProps: NO_AUTOFILL,
              }
            : undefined
        }
      />
    </div>
  )
}