// @vitest-environment happy-dom
/**
 * Global group-message push (agent global message toast): centered at the top, shows the
 * agent's avatar and name, clickable to jump to group chat; the close button dismisses
 * only this toast; a progress bar at the bottom auto-collapses.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { GroupMentionPush } from '../src/components/learn/workspace/GroupMentionPush'

describe('GroupMentionPush', () => {
  it('固定在顶部水平居中，显示 @用户 的群消息并支持点击跳转', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onOpen = vi.fn()
    const onClose = vi.fn()
    act(() => {
      root.render(
        createElement(GroupMentionPush, {
          push: {
            id: 'g1',
            goalId: 'goal-1',
            fromName: '导师龟',
            avatarId: 'turtle-tutor',
            text: '@用户 极限讲义更新好了',
          },
          onOpen,
          onClose,
        }),
      )
    })
    const push = document.querySelector('[data-group-mention-push]')
    expect(push).not.toBeNull()
    expect(push!.className).toContain('left-1/2')
    expect(push!.className).toContain('top-4')
    expect(push!.className).toContain('-translate-x-1/2')
    expect(push!.textContent).toContain('导师龟')
    expect(push!.textContent).toContain('在群聊里 @了你')
    expect(push!.textContent).toContain('@用户 极限讲义更新好了')
    // Avatar: image / icon are drawn in this round frame, with the @ badge stacked at the bottom-right
    expect(push!.querySelector('img') ?? push!.querySelector('svg')).not.toBeNull()
    // The auto-collapsing progress bar is present
    expect(push!.querySelector('.agent-toast-progress')).not.toBeNull()
    act(() => {
      push!.querySelector<HTMLElement>('[role="button"]')?.click()
    })
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ goalId: 'goal-1' }))
    expect(onClose).not.toHaveBeenCalled()
    act(() => {
      push!.querySelector<HTMLButtonElement>('[aria-label="关闭推送"]')?.click()
    })
    expect(onClose).toHaveBeenCalled()
    act(() => {
      root.unmount()
    })
    host.remove()
  })
})
