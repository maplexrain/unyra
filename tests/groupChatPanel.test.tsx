// @vitest-environment happy-dom
/**
 * Group chat layer: only the conversation list; @ specifies delivery, and with no @ the
 * background group-message dispatcher agent decides.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { GroupChatPanel, mentionContextAt } from '../src/components/agent/panel/GroupChatPanel'
import { AgentSettingsCardProvider, agentSettingsMessageId } from '../src/components/agent/panel/agentSettingsMessage'
import { mentionedAgentsOf } from '../src/components/agent/panel/groupMentions'
import { agentMatchesMentionQuery } from '../src/components/agent/panel/agentMentionMatch'
import { groupThreadIdOf } from '../src/learn/groupChat'
import type { ChannelMessage, WorkSession } from '../src/agent/types'

const agents = [
  { id: 'tutor' as const, name: '导师龟', avatarId: 'turtle-tutor' },
  { id: 'examiner' as const, name: '做题龟', avatarId: 'turtle-examiner' },
]

const message = (id: string, from: ChannelMessage['from'], text: string): ChannelMessage => ({
  id,
  kind: 'group',
  direction: from.kind === 'user' ? 'in' : 'out',
  from,
  to: { kind: 'group', id: 'group', name: '群聊' },
  text,
  ts: 1000,
  cc: [{ kind: 'role', id: 'tutor', name: '导师龟' }],
  goalId: 'g1',
})

describe('GroupChatPanel', () => {
  it('@ 解析只认已出现的完整名字，可一次点名多位', () => {
    expect(mentionedAgentsOf('@导师龟 请讲一下', agents).map((a) => a.id)).toEqual(['tutor'])
    expect(mentionedAgentsOf('@导师龟 @做题龟 你们分工', agents).map((a) => a.id)).toEqual([
      'tutor',
      'examiner',
    ])
    expect(mentionedAgentsOf('@导师龟，请讲一下', agents)).toEqual([])
    expect(mentionedAgentsOf('请找 @导师龟', agents)).toEqual([])
    expect(mentionedAgentsOf('没有点名的群消息', agents)).toEqual([])
  })

  it('只画群聊对话，不画思维层；消息里的 @ 名单可见', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [
            message('m1', { kind: 'user', id: 'u1', name: '用户' }, '@导师龟 讲讲极限'),
            message('m2', { kind: 'role', id: 'tutor', name: '导师龟' }, '@导师龟 收到，已派 work'),
          ],
          agents,
          onSend: vi.fn(() => true),
        }),
      )
    })
    expect(host.textContent).toContain('@导师龟 讲讲极限')
    expect(host.textContent).toContain('@导师龟 收到，已派 work')
    expect(host.textContent).toContain('@导师龟')
    expect(host.textContent).not.toContain('思维')
    // Neither the header nor the input's parent container has its own background / bottom border anymore
    const header = host.querySelector('[data-group-chat-header]')
    // The title bar overlays the message list without occupying a layout row.
    expect(header?.className).toContain('absolute')
    expect(header?.className).toContain('pointer-events-none')
    expect(header?.className).not.toContain('border-b')
    expect(header?.className).not.toContain('bg-')
    const composer = host.querySelector('[data-group-composer]')
    expect(composer?.className).not.toContain('bg-card')
    expect(composer?.className).toContain('bg-transparent')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('姓名时间行展示 @ 与发送者状态；不再有独立 mention 行，交付账和详细层可展开', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const m: ChannelMessage = {
      ...message(
        'm1',
        { kind: 'role', id: 'tutor', name: '导师龟' },
        '@用户 极限讲义已经更新\n\n---\n\n详细依据：先补了极限定义，再补了夹逼定理例题，最后把产物放到 微积分/极限。',
      ),
      mention: { kind: 'role', id: 'examiner', name: '做题龟' },
      delivery: { files: [{ path: '微积分/极限', action: 'updated' }], sources: [] },
    }
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [m],
          agents: [{ ...agents[0]!, running: true }, agents[1]!],
          onSend: vi.fn(() => true),
        }),
      )
    })
    const meta = host.querySelector('[data-message-meta]')
    expect(meta?.textContent).toContain('导师龟')
    expect(meta?.textContent).toContain('@导师龟')
    expect(meta?.textContent).toContain('工作中')
    expect(host.querySelector('[data-agent-status="running"]')).not.toBeNull()
    expect(host.querySelector('[data-mention-agent]')).toBeNull()
    expect(host.textContent).toContain('本轮交付')
    expect(host.textContent).not.toContain('详细依据')
    const delivery = host.querySelector('[data-delivery-block]')
    expect(delivery).not.toBeNull()
    // The delivery ledger sits inside the agent bubble's bottom, no longer a standalone card outside the bubble
    expect(delivery?.closest('.bg-bubble-agent')).not.toBeNull()
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-bubble-detail-toggle]')?.click()
    })
    expect(host.textContent).toContain('详细依据')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('调度失败兜底：弹出成员选择，点选后交给指定 agent', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onAssign = vi.fn()
    const onDismiss = vi.fn()
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [],
          agents,
          onSend: vi.fn(() => true),
          triageFallback: {
            message: message('m1', { kind: 'user', id: 'u1', name: '用户' }, '@用户 帮我安排一下'),
            agents,
          },
          onAssignTriageFallback: onAssign,
          onDismissTriageFallback: onDismiss,
        }),
      )
    })
    const dialog = document.querySelector('[data-group-triage-fallback]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('群消息调度失败')
    act(() => {
      dialog?.querySelector<HTMLButtonElement>('[data-triage-agent="examiner"]')?.click()
    })
    expect(onAssign).toHaveBeenCalledWith('examiner')
    act(() => {
      root.unmount()
    })
    host.remove()
  })


  it('无 @ 时在输入框上方静默问「派给谁」：↑↓ 换人、Enter 确认、Esc 交给调度', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onAssign = vi.fn()
    const onAuto = vi.fn()
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [],
          agents,
          onSend: vi.fn(() => true),
          dispatchAsk: {
            message: message('m1', { kind: 'user', id: 'u1', name: '用户' }, '帮我安排一下这周'),
            agents,
          },
          onAssignDispatch: onAssign,
          onDispatchAuto: onAuto,
          dispatchWaitMs: 3000,
        }),
      )
    })
    const tip = host.querySelector('[data-group-dispatch-ask]')
    expect(tip).not.toBeNull()
    expect(tip?.textContent).toContain('这条消息派给谁')
    expect(tip?.textContent).toContain('导师龟')
    expect(tip?.textContent).toContain('做题龟')
    // Quiet: does not steal focus, does not open a modal
    expect(document.querySelector('[role="dialog"]')).toBeNull()

    const textarea = host.querySelector('textarea')!
    // First one highlighted by default; press ↓ to the second then Enter to send to 做题龟
    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onAssign).toHaveBeenCalledWith('examiner')

    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onAuto).toHaveBeenCalledTimes(1)

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('刚发送时的旧草稿不会被误判为“正在输入下一条”，清空后才允许自动调度', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onAuto = vi.fn()
    const baseProps = {
      messages: [],
      agents,
      onSend: vi.fn(() => true),
      onDispatchAuto: onAuto,
    }
    const setValue = (textarea: HTMLTextAreaElement, value: string): void => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(textarea, value)
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    }
    act(() => {
      root.render(createElement(GroupChatPanel, baseProps))
    })
    const textarea = host.querySelector('textarea')!
    act(() => {
      setValue(textarea, '帮我安排一下这周')
    })
    // The bridge accepts the send (dispatchAsk appears) before submit() clears the draft one microtask later.
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          ...baseProps,
          dispatchAsk: {
            message: message('m1', { kind: 'user', id: 'u1', name: '用户' }, '帮我安排一下这周'),
            agents,
          },
        }),
      )
    })
    expect(onAuto).not.toHaveBeenCalled()
    act(() => {
      setValue(textarea, '')
    })
    expect(onAuto).not.toHaveBeenCalled()
    act(() => {
      setValue(textarea, '新的问题')
    })
    expect(onAuto).toHaveBeenCalledTimes(1)
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('用户开始写下一句时，静默询问立刻收掉并交给调度', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onAuto = vi.fn()
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [],
          agents,
          onSend: vi.fn(() => true),
          dispatchAsk: {
            message: message('m1', { kind: 'user', id: 'u1', name: '用户' }, '帮我安排一下这周'),
            agents,
          },
          onDispatchAuto: onAuto,
        }),
      )
    })
    const textarea = host.querySelector('textarea')!
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(textarea, '新的问题')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(onAuto).toHaveBeenCalled()
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('一级列表只画主楼；点「评论」进入评论串后才看到楼内回复', () => {
    const rootMessage = message('m1', { kind: 'role', id: 'examiner', name: '做题龟' }, '@导师龟 帮我查一下')
    rootMessage.threadId = groupThreadIdOf('g1', 'm1')
    const comment = message('m2', { kind: 'role', id: 'tutor', name: '导师龟' }, '@做题龟 收到，已开工')
    comment.threadId = groupThreadIdOf('g1', 'm1')
    comment.threadRootId = 'm1'

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [rootMessage, comment],
          agents,
          onSend: vi.fn(() => true),
        }),
      )
    })
    expect(host.textContent).toContain('@导师龟 帮我查一下')
    expect(host.textContent).not.toContain('@做题龟 收到，已开工')
    const commentButton = host.querySelector<HTMLButtonElement>('button[title="group:g1>m1"]')
    expect(commentButton).not.toBeNull()
    // The comment entry lives inside the bubble, no longer in the message area below it
    expect(commentButton!.closest('[class*="bg-bubble-agent"]')).not.toBeNull()
    act(() => {
      commentButton!.click()
    })
    expect(host.textContent).toContain('评论串')
    expect(host.textContent).toContain('原消息')
    expect(host.textContent).toContain('@做题龟 收到，已开工')
    expect(host.textContent).toContain('group:g1>m1')

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('@ 候选支持拼音全拼、首字母与别名匹配', () => {
    const tutor = { id: 'tutor' as const, name: '导师龟', aliases: ['导师'] }
    const examiner = { id: 'examiner' as const, name: '做题龟', aliases: ['小做'] }
    expect(agentMatchesMentionQuery(tutor, 'daoshi')).toBe(true)
    expect(agentMatchesMentionQuery(tutor, 'dsg')).toBe(true)
    expect(agentMatchesMentionQuery(examiner, 'zuoti')).toBe(true)
    expect(agentMatchesMentionQuery(examiner, 'ztg')).toBe(true)
    expect(agentMatchesMentionQuery(examiner, 'tutor')).toBe(false)
    expect(agentMatchesMentionQuery(examiner, '')).toBe(true)
  })

  it('按 @ 拼音过滤后，Tab 采用当前高亮的候选', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(createElement(GroupChatPanel, { messages: [], agents, onSend: vi.fn(() => true) }))
    })
    const textarea = host.querySelector('textarea')
    expect(textarea).not.toBeNull()
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
    expect(setter).toBeTruthy()
    act(() => {
      setter!.call(textarea, '@dsg')
      textarea!.dispatchEvent(new Event('input', { bubbles: true }))
      textarea!.setSelectionRange(4, 4)
      textarea!.dispatchEvent(new Event('select', { bubbles: true }))
    })
    // The @ picker is portaled to document.body (it must not be clipped by the composer column)
    expect(document.querySelector('[role="listbox"]')?.textContent ?? '').toContain('导师龟')
    act(() => {
      textarea!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    expect(textarea!.value).toBe('@导师龟 ')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('@ 提示只跟当前光标：删掉 @ 或名字后打空格就收起', () => {
    expect(mentionContextAt('@', 1)).toEqual({ start: 0, query: '' })
    expect(mentionContextAt('请大家 @导', 6)).toEqual({ start: 4, query: '导' })
    // After deleting the @ there must be no more candidates
    expect(mentionContextAt('请', 1)).toBeNull()
    // Once a name is chosen and a space added, the hint must close; it cannot stay hanging
    expect(mentionContextAt('@导师龟 ', 5)).toBeNull()
    expect(mentionContextAt('abc@导师龟', 8)).toBeNull()
  })

  it('只画最近一屏消息，旧消息不一次性塞进 DOM', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const many = Array.from({ length: 61 }, (_, i) =>
      message(`m${i}`, { kind: 'user', id: 'u1', name: '用户' }, `消息-${i}-内容`),
    )
    act(() => {
      root.render(createElement(GroupChatPanel, { messages: many, agents, onSend: vi.fn(() => true) }))
    })
    expect(host.textContent).toContain('消息-60-内容')
    expect(host.textContent).not.toContain('消息-0-内容')
    expect(host.textContent).toContain('向上滚动加载更早的消息')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('没有 @ 时提交空目标列表，交给群消息调度 agent，而不是默认点名某个角色', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onSend = vi.fn(() => true)
    act(() => {
      root.render(createElement(GroupChatPanel, { messages: [], agents, onSend }))
    })
    const textarea = host.querySelector('textarea') as HTMLTextAreaElement
    const scroll = host.querySelector<HTMLElement>('[data-message-scroll]')!
    const scrollTo = vi.fn()
    scroll.scrollTo = scrollTo
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    act(() => {
      setter?.call(textarea, '帮我把这周的安排列一下')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => {
      host.querySelector<HTMLButtonElement>('button[title="发送"]')?.click()
    })
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledWith('帮我把这周的安排列一下', [], undefined)
    // The sent message must land at the bottom: even if scrolled up before, it returns to the latest and resumes following
    await vi.waitFor(() => expect(scrollTo).toHaveBeenCalled())
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('没有目标时输入区禁用并显示原因', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [],
          agents,
          disabledReason: '先选择学习目标',
          onSend: vi.fn(() => true),
        }),
      )
    })
    const textarea = host.querySelector('textarea')
    expect(textarea?.disabled).toBe(true)
    expect(host.textContent).toContain('先选择学习目标')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('没有评论时不显示评论入口；有评论时入口铺满整行', () => {
    const plain = message('m1', { kind: 'role', id: 'tutor', name: '导师龟' }, '这一条还没有人评论')
    const commented = message('m2', { kind: 'role', id: 'examiner', name: '做题龟' }, '这一条已经有评论')
    commented.threadId = groupThreadIdOf('g1', 'm2')
    const reply = message('m3', { kind: 'role', id: 'tutor', name: '导师龟' }, '楼内回复')
    reply.threadId = groupThreadIdOf('g1', 'm2')
    reply.threadRootId = 'm2'

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(GroupChatPanel, { messages: [plain, commented, reply], agents, onSend: vi.fn(() => true) }),
      )
    })

    // 0 comments: there should not even be an entry (start a new thread via the context menu)
    expect(host.querySelector('button[title="group:g1>m1"]')).toBeNull()
    // Has comments: the entry exists, and the button itself fills the bubble's available width
    const entry = host.querySelector<HTMLButtonElement>('button[title="group:g1>m2"]')
    expect(entry).not.toBeNull()
    expect(entry!.className).toContain('w-full')
    expect(entry!.textContent).toContain('评论 1')

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('气泡右键菜单：复制写剪贴板，评论可直接开新评论串', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true,
    })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onToast = vi.fn()
    const onDeleteMessage = vi.fn()
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [message('m1', { kind: 'role', id: 'tutor', name: '导师龟' }, '右键我试试')],
          agents,
          onSend: vi.fn(() => true),
          onToast,
          onDeleteMessage,
        }),
      )
    })

    const bubble = host.querySelector<HTMLElement>('[class*="bg-bubble-agent"]')
    expect(bubble).not.toBeNull()
    act(() => {
      bubble!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 240 }))
    })

    const menu = document.querySelector<HTMLElement>('[role="menu"]')
    expect(menu).not.toBeNull()
    const items = Array.from(menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    expect(items.map((b) => b.textContent)).toEqual(['复制', '评论', '删除'])

    await act(async () => {
      items[0]!.click()
      await Promise.resolve()
    })
    expect(writeText).toHaveBeenCalledWith('右键我试试')
    expect(onToast).toHaveBeenCalledWith('已复制消息')
    expect(document.querySelector('[role="menu"]')).toBeNull()

    // Right-click → 删除: asks the host to remove that message from the list, closes the menu
    act(() => {
      bubble!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 240 }))
    })
    const forDelete = document.querySelector<HTMLElement>('[role="menu"]')!
    act(() => {
      Array.from(forDelete.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((b) => b.textContent === '删除')!.click()
    })
    expect(onDeleteMessage).toHaveBeenCalledTimes(1)
    expect(onDeleteMessage.mock.calls[0]![0].id).toBe('m1')
    expect(document.querySelector('[role="menu"]')).toBeNull()

    // Right-click again, go through "评论": even with 0 comments a thread can open
    act(() => {
      bubble!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 240 }))
    })
    const again = document.querySelector<HTMLElement>('[role="menu"]')!
    act(() => {
      Array.from(again.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((b) => b.textContent === '评论')!.click()
    })
    expect(host.textContent).toContain('评论串')
    expect(host.textContent).toContain('原消息')
    expect(document.querySelector('[role="menu"]')).toBeNull()

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('顶部栏显示正在工作的头像组：多人叠放并显示人数', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [],
          agents: [
            { ...agents[0]!, running: true },
            { ...agents[1]!, running: true },
          ],
          onSend: vi.fn(() => true),
        }),
      )
    })
    const stack = host.querySelector('[data-working-agents]')
    expect(stack).not.toBeNull()
    expect(host.querySelector('[data-group-chat-header] [data-working-agents]')).not.toBeNull()
    expect(stack?.textContent).toContain('2 位工作中')
    expect(stack?.querySelectorAll('img, svg').length).toBeGreaterThanOrEqual(2)
    expect(stack?.className).toContain('group/working')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('图片在气泡内宫格，普通文件挂气泡外；气泡宽 450', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const withAttachments: ChannelMessage = {
      ...message('m1', { kind: 'user', id: 'u1', name: '用户' }, '@导师龟 看下这两份'),
      attachments: {
        images: [
          { id: 'img-1', name: '猫.png', rel: 'static/img-1.png', mime: 'image/png', bytes: 120 },
        ],
        files: [{ name: '说明.txt', rel: 'static/note.txt', bytes: 20, binary: false }],
      },
    }
    act(() => {
      root.render(createElement(GroupChatPanel, { messages: [withAttachments], agents, onSend: vi.fn(() => true) }))
    })
    const imageButton = host.querySelector<HTMLButtonElement>('button[title^="猫.png"]')
    expect(imageButton).not.toBeNull()
    // Images are inside the bubble, ordinary files outside it
    expect(imageButton?.closest('.bg-bubble-user')).not.toBeNull()
    const fileButton = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('说明.txt'))
    expect(fileButton?.closest('.bg-bubble-user')).toBeNull()
    expect(host.querySelector('.max-w-\\[450px\\]')).not.toBeNull()
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('深链：打开群聊后滚到待定位的那条消息，并通知宿主清掉待定位 id', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const scrolled = vi.fn()
    const old = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrolled
    const handled = vi.fn()
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [
            message('m1', { kind: 'user', id: 'u1', name: '用户' }, '@导师龟 第一条'),
            message('m2', { kind: 'role', id: 'tutor', name: '导师龟' }, '@用户 第二条'),
          ],
          agents,
          onSend: vi.fn(() => true),
          focusMessageId: 'm2',
          onFocusMessageHandled: handled,
        }),
      )
    })
    await vi.waitFor(() => expect(scrolled).toHaveBeenCalled())
    expect(handled).toHaveBeenCalledTimes(1)
    HTMLElement.prototype.scrollIntoView = old
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('打开群聊里的 agent 设置后最终居中，贴底跟随不能把它压回列表底部', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const scrollTo = vi.fn()
    const renderCard = () =>
      createElement('div', { 'data-agent-settings-reveal': '', 'data-open': '1' }, '设置内容')
    const panel = (focusId?: string) =>
      createElement(
        AgentSettingsCardProvider,
        { render: renderCard },
        createElement(GroupChatPanel, {
          messages: [
            message('m1', { kind: 'user', id: 'u1', name: '用户' }, '@导师龟 第一条'),
            {
              ...message('m2', { kind: 'role', id: 'tutor', name: '导师龟' }, ''),
              id: agentSettingsMessageId('tutor'),
              agentSettings: { agentId: 'tutor' },
            } as ChannelMessage,
          ],
          agents,
          onSend: vi.fn(() => true),
          ...(focusId ? { focusMessageId: focusId } : {}),
        }),
      )
    act(() => {
      root.render(panel())
    })
    const scroll = host.querySelector<HTMLElement>('[data-message-scroll]')!
    scroll.scrollTo = scrollTo
    act(() => {
      root.render(panel(agentSettingsMessageId('tutor')))
    })
    // The append must not trigger `restoreFollow` (`{top, behavior}` without `left`): that jump
    // would happen first and leave the card glued to the bottom edge.
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(scrollTo.mock.calls.filter(([arg]) => arg && !('left' in arg))).toHaveLength(0)
    await vi.waitFor(
      () => {
        const centered = scrollTo.mock.calls.some(([arg]) => arg && 'left' in arg)
        expect(centered).toBe(true)
      },
      { timeout: 2000 },
    )
    // The last programmatic move is the centering pass, not `restoreFollow`'s `{top, behavior}`.
    const last = scrollTo.mock.calls.at(-1)?.[0] as ScrollToOptions
    expect(last.behavior).toBe('smooth')
    expect(last).toHaveProperty('left')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('贴底时「回到最新」按钮仍显示，但禁用并变灰', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(createElement(GroupChatPanel, { messages: [], agents, onSend: vi.fn(() => true) }))
    })
    const button = host.querySelector<HTMLButtonElement>('[data-follow-latest]')
    expect(button).not.toBeNull()
    expect(button?.disabled).toBe(true)
    expect(button?.className).toContain('bg-line/45')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('work 面板挂在该 agent 最后一条消息下面：每个 agent 一份，同一 agent 不重复', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const sessionOf = (id: string, roleId: WorkSession['roleId'], name: string): WorkSession => ({
      id,
      name,
      roleId,
      roleConversationId: `c-${roleId}`,
      status: 'idle',
      runs: 1,
      createdAt: 1_000,
      lastActiveAt: 2_000,
      runtimeMs: 0,
      systemPrompt: '',
      messages: [],
      execTrace: [],
    })
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [
            message('m1', { kind: 'user', id: 'u1', name: '用户' }, '@导师龟 开始'),
            message('m2', { kind: 'role', id: 'tutor', name: '导师龟' }, '第一句'),
            message('m3', { kind: 'role', id: 'examiner', name: '做题龟' }, '我接'),
            message('m4', { kind: 'role', id: 'tutor', name: '导师龟' }, '第二句'),
          ],
          agents,
          onSend: vi.fn(() => true),
          workDockOf: (roleId) =>
            roleId === 'tutor'
              ? { source: { sessions: [sessionOf('w-t', 'tutor', 'tutor-work')], live: [] } }
              : roleId === 'examiner'
                ? { source: { sessions: [sessionOf('w-e', 'examiner', 'examiner-work')], live: [] } }
                : undefined,
        }),
      )
    })
    // One dock per agent; 导师龟 said two sentences, docked only once under the last one
    expect(host.querySelectorAll('[data-work-dock]')).toHaveLength(2)
    expect(host.textContent?.match(/tutor-work/g)).toHaveLength(1)
    expect(host.textContent?.match(/examiner-work/g)).toHaveLength(1)
    const text = host.textContent ?? ''
    expect(text.indexOf('第二句')).toBeLessThan(text.indexOf('tutor-work'))
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('空态提示词模板点击后填入输入框，并把 [] 选中给用户替换', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(createElement(GroupChatPanel, { messages: [], agents, onSend: vi.fn(() => true) }))
    })
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea')
    expect(textarea).not.toBeNull()
    const template = '我想学习 []，帮我规划路线'
    const button = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-prompt-template]')).find(
      (el) => el.textContent === template,
    )
    await act(async () => {
      button?.click()
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })
    expect(textarea?.value).toBe(template)
    const placeholder = template.indexOf('[]')
    expect(textarea?.selectionStart).toBe(placeholder)
    expect(textarea?.selectionEnd).toBe(placeholder + 2)
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('系统任务派发气泡也有指向头像的三角（不是一张无主的卡片）', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const dispatch = message(
      'm1',
      { kind: 'user', id: 'u1', name: '用户' },
      '「高数路线」工作流已启动：api.relay.get({ name: "wf.teach-node.mf8k2x9a" })',
    )
    act(() => {
      root.render(createElement(GroupChatPanel, { messages: [dispatch], agents, onSend: vi.fn(() => true) }))
    })
    const row = host.querySelector('[data-workflow-dispatch="true"]')
    expect(row).not.toBeNull()
    expect(row?.querySelector('[data-bubble-tail="right"]')).not.toBeNull()
    act(() => {
      root.unmount()
    })
    host.remove()
  })
})
