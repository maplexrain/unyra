/**
 * 输入框「更多」菜单只剩「文件」一项：对话历史、压缩上下文、超级导师设置等旧入口
 * 都不该再出现在这一层。斜杠命令模块已删除，这里锁住菜单面的收敛结果。
 */
// @vitest-environment happy-dom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlusMenu } from '../src/components/agent/panel/PlusMenu'

const roots: Array<ReturnType<typeof createRoot>> = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => root.unmount())
  }
})

describe('更多菜单只剩文件', () => {
  it('一级菜单只有一项「文件」，旧入口一个都不留', () => {
    const onAttach = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(
        createElement(PlusMenu, {
          menuMounted: true,
          menuClosing: false,
          menuOpen: true,
          panelMount: () => {},
          buttonMount: () => {},
          toggle: () => {},
          plusButtonClass: '',
          onAttach,
        }),
      )
    })

    const items = host.querySelectorAll('[role="menuitem"]')
    expect(items).toHaveLength(1)
    expect(items[0]?.textContent).toContain('文件')
    expect(host.textContent).not.toContain('对话历史')
    expect(host.textContent).not.toContain('压缩上下文')
    expect(host.textContent).not.toContain('超级导师设置')
    expect(host.textContent).not.toContain('新建对话')

    act(() => {
      ;(items[0] as HTMLButtonElement).click()
    })
    expect(onAttach).toHaveBeenCalledTimes(1)
  })
})
