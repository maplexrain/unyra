/**
 * 「+」菜单的状态机：展开 / 退场、点别处与 Esc 的收起。
 *
 * 菜单只剩一项「文件」——对话历史、压缩、超级导师设置等旧入口都已摘除；
 * 图片仍走粘贴 / 拖拽，不在菜单里单列。
 */

import { useEffect, useRef } from 'react'

export interface PlusMenuArgs {
  menuOpen: boolean
  menuMounted: boolean
  menuClosing: boolean
  setMenuOpen: (next: boolean) => void
  /** 那颗「+」按钮自己（点在它上面不算「点别处」） */
  buttonMount: (el: HTMLButtonElement | null) => void
  /** 弹出来的那一块自己：同上 */
  panelMount: (el: HTMLDivElement | null) => void
}

export interface PlusMenuApi {
  /** 逻辑上的展开状态（那颗「+」的 aria-expanded 与高亮都看它） */
  menuOpen: boolean
  /** 要不要渲染：收起后先播退场动画，播完才由 usePresence 置 false */
  menuMounted: boolean
  /** 正在播退场动画（那时断掉指针事件） */
  menuClosing: boolean
  buttonMount: (el: HTMLButtonElement | null) => void
  panelMount: (el: HTMLDivElement | null) => void
  /** 打开 / 收起：收起走 usePresence（先播退场再卸载） */
  toggle: () => void
  /** 那颗「+」按钮上的高亮类 */
  plusButtonClass: string
}

export function usePlusMenu({
  menuOpen,
  menuMounted,
  menuClosing,
  setMenuOpen,
  buttonMount,
  panelMount,
}: PlusMenuArgs): PlusMenuApi {
  const btnEl = useRef<HTMLButtonElement | null>(null)
  const panelEl = useRef<HTMLDivElement | null>(null)

  /**
   * 点别处 / 按 Esc 都收起「+」菜单。判据是**整个菜单组件**（那颗按钮 + 弹出来的那一块），
   * 而不是只看按钮——点在菜单项上时，mousedown 先到 document，菜单不能被当场卸载，
   * 否则紧接着的 click 会落在不存在的节点上。
   */
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (btnEl.current?.contains(target) || panelEl.current?.contains(target)) return
      setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen, setMenuOpen])

  return {
    menuOpen,
    menuMounted,
    menuClosing,
    buttonMount: (el) => {
      btnEl.current = el
      buttonMount(el)
    },
    panelMount: (el) => {
      panelEl.current = el
      panelMount(el)
    },
    toggle: () => setMenuOpen(!menuOpen),
    plusButtonClass: 'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition ' +
      (menuOpen ? 'bg-line/60 text-ink' : 'text-ink-soft hover:bg-line/60 hover:text-ink'),
  }
}
