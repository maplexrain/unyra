/**
 * 内容渲染显示层的**选区菜单控制器**：任何文件浏览页接上它，就同时拥有
 * 「选中文字 → 弹菜单 → 标记 / 注解 / 了解」这一整套交互。
 *
 * 这一层只认两样东西，都不绑具体文件类型：
 * - `SurfaceSelection`（选区数据，见 lib/contentSurface）：由各页给一个 `read` 适配器产出
 *   （文档读 `docSelection`，PDF / 网页以后也可以给各自的读取器）；
 * - 注解存储适配器（`SurfaceAnnotationStore`）：文档页写节点、外部文件写节点或本地、
 *   PDF 写页内矩形——怎么存是适配器的事，菜单动作只有这一份实现。
 *
 * 因此页面不再各写一遍「了解要不要先 dismiss、标记怎么 toggle、注解命中哪一条」，
 * 只提供存储与「了解」的实现，其余全在这里。
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import type { Annotation, AnnotationAnchor, AnnotationStyle } from '../../../learn/types'
import type { SurfaceSelection } from '../../../lib/contentSurface'
import { docSelection } from '../../../lib/contentSurface'
import { canAnnotate } from '../../../lib/annotation'
import { annotationDomKey } from '../../../learn/annotationModel'
import { usePresence } from '../../../lib/presence'
import { t } from '../../../i18n'
import { useAnnotationLayer } from '../note/useAnnotationLayer'
import { SelectionMenuPopup, type MenuAction } from '../note/selectionMenu'

/** 注解怎么落盘：由页面给的适配器决定（节点 store / 本地存储 / PDF 矩形） */
export interface SurfaceAnnotationSave {
  term: string
  body: string
  style?: AnnotationStyle
  occurrence?: number
  anchor: AnnotationAnchor
  existingId?: string
}

export interface SurfaceAnnotationStore {
  /** 这一份内容当前的注解（渲染与命中判断共用） */
  annotations: Annotation[]
  save: (input: SurfaceAnnotationSave) => void
  remove: (id: string) => void
  /** 「了解」结果落到同锚点；没有实现时，了解只由页面自己处理 */
  saveUnderstand?: (term: string, anchor: AnnotationAnchor, body: string) => void
}

/** 选区读取适配器：文档 / PDF / 网页各自实现，控制器不猜 DOM 结构 */
export type SurfaceSelectionReader = (
  root: HTMLElement,
  range: Range,
  geometry: { caretX: number; caretY: number },
) => SurfaceSelection | null

/**
 * 「了解」适配器。
 * - 返回字符串：控制器负责把它落到 `saveUnderstand` 并 toast（本地文件、后续 PDF 即用）；
 * - 返回 void：页面自己处理（节点文档页打开追问面板，注解由 Agent 写回）。
 */
export type SurfaceUnderstandHandler = (
  selection: SurfaceSelection,
) => Promise<string | void> | string | void

interface Opts {
  /** 正文根：选区必须落在它里面才算 */
  rootRef: RefObject<HTMLElement | null>
  /** 这一份内容的源文（默认读取器拿它换区间） */
  content: string
  /** 渲染结果：它一变，正文 DOM 就换了，mouseup 监听跟着重挂 */
  html?: string
  store: SurfaceAnnotationStore
  /** 选区读取器；缺省用文档读取器（docSelection） */
  read?: SurfaceSelectionReader
  /** 了解；缺省时菜单不显示「了解」项 */
  understand?: SurfaceUnderstandHandler
  /** 页面还在等 Agent 写完：了解项先禁用 */
  pending?: boolean
  onToast?: (msg: string) => void
  /** 词条还注解得了吗；缺省用 canAnnotate(root, term) */
  validateTerm?: (term: string) => boolean
  /** 正文注解浮层上的「追问」：节点文档页接到自己的追问面板 */
  onFollowUp?: (id: string, term: string, anchor?: { x: number; y: number }) => void
}

const HIT_MESSAGE = '这里已有注解，请先修改或删除那条注解'

function labelOf(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 24 ? `${flat.slice(0, 24)}…` : flat
}

export function useSurfaceSelection({
  rootRef,
  content,
  html,
  store,
  read,
  understand,
  pending = false,
  onToast,
  validateTerm,
  onFollowUp,
}: Opts) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const noteRef = useRef<HTMLTextAreaElement | null>(null)
  const [menu, setMenu] = useState<SurfaceSelection | null>(null)
  /** 了解请求在途：菜单项禁用，避免连点两次 */
  const [understanding, setUnderstanding] = useState(false)
  const {
    setOpen: setMenuOpen,
    mounted: menuMounted,
    closing: menuClosing,
  } = usePresence()
  const [noting, setNoting] = useState(false)
  const [note, setNote] = useState('')

  /** 适配器每轮都可能是新箭头函数：放 ref，避免 mouseup 监听反复重挂 */
  const storeRef = useRef(store)
  storeRef.current = store
  const readRef = useRef<SurfaceSelectionReader | null>(read ?? null)
  readRef.current = read ?? null
  const understandRef = useRef<SurfaceUnderstandHandler | null>(understand ?? null)
  understandRef.current = understand ?? null
  const validateRef = useRef(validateTerm ?? null)
  validateRef.current = validateTerm ?? null
  const toastRef = useRef(onToast)
  toastRef.current = onToast

  const toast = (msg: string) => toastRef.current?.(msg)

  const cannot = (term: string): boolean => {
    if (validateRef.current) {
      const ok = validateRef.current(term)
      if (!ok) toast('选中的内容里没有可注解的文字')
      return !ok
    }
    if (!term) {
      toast('选中的内容里没有可注解的文字')
      return true
    }
    const root = rootRef.current
    if (!root || !canAnnotate(root, term)) {
      toast(t('该词已不在正文中，无法注解'))
      return true
    }
    return false
  }

  const dismiss = () => {
    setNote('')
    setNoting(false)
    setMenuOpen(false)
    window.getSelection()?.removeAllRanges()
  }

  const openMenu = (selection: SurfaceSelection) => {
    setMenu(selection)
    setMenuOpen(true)
    setNote('')
    setNoting(false)
  }

  // 选中文字 → 弹出菜单。绑在 document 上：从正文里拖、在正文外松手都收得到。
  useEffect(() => {
    const onUp = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      // 右键有它自己的菜单（复制 / 粘贴 / 定位源码），两个同时弹会叠在一起
      if (e.button !== 0) return
      window.setTimeout(() => {
        const root = rootRef.current
        if (!root) return
        const sel = window.getSelection()
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
          setMenuOpen(false)
          return
        }
        const range = sel.getRangeAt(0)
        if (!root.contains(range.commonAncestorContainer)) {
          setMenuOpen(false)
          return
        }
        const reader = readRef.current
        const surface = reader
          ? reader(root, range, { caretX: e.clientX, caretY: e.clientY })
          : docSelection(root, range, content, { caretX: e.clientX, caretY: e.clientY })
        if (!surface) {
          setMenuOpen(false)
          return
        }
        openMenu(surface)
      }, 0)
    }
    document.addEventListener('mouseup', onUp)
    return () => document.removeEventListener('mouseup', onUp)
    // content 与 html 同源（html 由它渲染而来）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, content])

  // 点击别处 / 滚动 / Esc 收起
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      setNoting(false)
      setMenuOpen(false)
    }
    const onScroll = (e: Event) => {
      // 菜单内部（输入框变长、tip 滚动）的滚动不算「视图动了」
      if (menuRef.current?.contains(e.target as Node)) return
      setNoting(false)
      setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setNoting(false)
      setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [setMenuOpen])

  // 菜单贴着选区出现：横向从选区左沿起，纵向优先下沿外 8px，放不下再翻上去并夹进视口
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el || !menu) return
    const menuW = el.offsetWidth
    const menuH = el.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const left = Math.min(Math.max(8, menu.anchorLeft), Math.max(8, vw - menuW - 8))
    let top = menu.anchorBottom + 8
    if (top + menuH > vh - 8) top = menu.anchorTop - menuH - 8
    top = Math.min(Math.max(8, top), Math.max(8, vh - menuH - 8))
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [menu, noting, menuMounted])

  useEffect(() => {
    if (noting) noteRef.current?.focus({ preventScroll: true })
  }, [noting])

  // 数字键触发菜单项：按屏幕上的第几项就按几
  useEffect(() => {
    if (!menu || noting) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      const n = Number(e.key)
      if (!Number.isInteger(n) || n < 1) return
      const btn = menuRef.current?.querySelector<HTMLButtonElement>(
        '[data-hotkey="' + n + '"], [data-hotkey-alt="' + n + '"]',
      )
      if (!btn || btn.disabled) return
      e.preventDefault()
      btn.click()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu, noting])

  const hitAnnotation = (selection: SurfaceSelection): Annotation | undefined => {
    const ids = (selection.targets ?? []).map((target) => target.id)
    return storeRef.current.annotations.find((a: Annotation) => ids.includes(annotationDomKey(a)))
  }

  /**
   * 注解输入框保存：命中既有注解就改那一条，否则按精确 anchor 新建。
   * 这也是 `useAnnotationLayer`（正文浮层上的「修改」）走的同一条路。
   */
  const saveAnnotation = (
    term: string,
    body: string,
    style?: AnnotationStyle,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    existingId?: string,
  ): void => {
    storeRef.current.save({
      term,
      body,
      style,
      occurrence: occurrence ?? 0,
      anchor: anchor ?? { type: 'term', term, occurrence: occurrence ?? 0 },
      existingId,
    })
    if (body) {
      toast(existingId ? t('已更新「{0}」的注解', term) : t('已为「{0}」添加注解', term))
    } else {
      toast(existingId ? t('已更新「{0}」的标记', term) : t('已为「{0}」添加标记', term))
    }
  }

  const saveInlineNote = (body: string): boolean => {
    if (!menu) return false
    if (cannot(menu.term ?? '')) return false
    const hit = hitAnnotation(menu)
    const picked = menu
    dismiss()
    saveAnnotation(
      picked.term ?? '',
      body.trim(),
      undefined,
      hit?.occurrence ?? picked.occurrence ?? 0,
      picked.anchor ?? { type: 'term', term: picked.term ?? '', occurrence: picked.occurrence ?? 0 },
      hit?.id,
    )
    return true
  }

  const runUnderstand = async (): Promise<void> => {
    const picked = menu
    const handler = understandRef.current
    if (!picked || !handler) return
    dismiss()
    if (cannot(picked.term)) return
    setUnderstanding(true)
    try {
      const result = await handler(picked)
      if (typeof result === 'string' && result.trim()) {
        storeRef.current.saveUnderstand?.(picked.term, picked.anchor, result.trim())
        toast(t('已了解「{0}」', labelOf(picked.text)))
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : t('了解失败，请重试'))
    } finally {
      setUnderstanding(false)
    }
  }

  /**
   * 一项真正做什么：所有文件浏览页共用这一份动作语义。
   * - 标记：已有标记就取消；已有注解时不允许再标（否则会被当成「删注解」）；
   * - 注解：命中既有注解则编辑它，否则按精确 anchor 新建；
   * - 了解：交给适配器，返回字符串时控制器负责落盘。
   */
  const runAction = (key: MenuAction['key']): void => {
    if (!menu) return
    if (key === 'understand') {
      void runUnderstand()
      return
    }
    const picked = menu
    if (key === 'mark') {
      const term = picked.term ?? ''
      const targets = picked.targets ?? []
      dismiss()
      if (!term) return
      const markTarget = [...targets].reverse().find((target) => target.mark)
      if (markTarget) {
        storeRef.current.remove(markTarget.id)
        toast(t('已取消标记'))
        return
      }
      if (targets.some((target) => target.hasBody)) {
        toast(t(HIT_MESSAGE))
        return
      }
      saveAnnotation(term, '', undefined, picked.occurrence ?? 0, picked.anchor)
      return
    }
    // 注解
    const hit = hitAnnotation(picked)
    dismiss()
    openNote(
      picked.term ?? '',
      picked.occurrence ?? 0,
      { x: picked.caretX, y: picked.caretY },
      picked.anchor,
      hit?.id,
    )
  }

  const { dialog: noteDialog, openNote, annotationActions } = useAnnotationLayer({
    annotations: store.annotations,
    cannotAnnotate: cannot,
    onSaveAnnotation: saveAnnotation,
    onDeleteAnnotation: (id) => storeRef.current.remove(id),
    ...(onFollowUp ? { onFollowUp } : {}),
  })

  const existingNote = menu
    ? store.annotations.find(
        (a) =>
          a.kind === 'note' &&
          !!a.body.trim() &&
          !!menu.targets?.some((target) => target.id === annotationDomKey(a)),
      )?.body
    : ''

  const overlay: ReactNode = menuMounted ? (
    <SelectionMenuPopup
      menu={menu}
      pending={pending || understanding}
      canUnderstand={!!understand}
      menuRef={menuRef}
      noteRef={noteRef}
      noting={noting}
      note={note}
      setNote={setNote}
      setNoting={setNoting}
      existingNote={existingNote}
      onSaveNote={saveInlineNote}
      menuClosing={menuClosing}
      runAction={runAction}
      onClose={dismiss}
    />
  ) : null

  return {
    menu,
    menuRef,
    menuMounted,
    menuClosing,
    overlay,
    noteDialog,
    annotationActions,
    openMenu,
    dismiss,
  }
}
