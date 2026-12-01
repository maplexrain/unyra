import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  CHAT_SIDE_DEFAULT_PCT,
  CHAT_SIDE_EXIT_MS,
  CHAT_SIDE_MAX_PCT,
  CHAT_SIDE_MIN_PCT,
  chatSideChannelKey,
  chatSideTargetKey,
  clampChatSidePct,
  dropChatSideTarget,
  putChatSideTarget,
  type ChatSideTarget,
} from '../src/components/agent/panel/chatSidePane'

describe('聊天副栏宽度', () => {
  it('默认 50%，上下限 20% / 80%', () => {
    expect(CHAT_SIDE_DEFAULT_PCT).toBe(50)
    expect(CHAT_SIDE_MIN_PCT).toBe(20)
    expect(CHAT_SIDE_MAX_PCT).toBe(80)
    expect(clampChatSidePct(50)).toBe(50)
    expect(clampChatSidePct(5)).toBe(20)
    expect(clampChatSidePct(95)).toBe(80)
  })

  it('非法值回到默认宽度，浮点值收一位', () => {
    expect(clampChatSidePct(Number.NaN)).toBe(50)
    expect(clampChatSidePct(33.333)).toBe(33.3)
  })
})

describe('聊天副栏通道绑定', () => {
  it('群聊按目标隔离，私聊按会话隔离', () => {
    expect(
      chatSideChannelKey({
        groupOpen: true,
        goalId: 'goal-a',
        mode: 'tutor',
        conversationId: 'conv-a',
      }),
    ).toBe('group:goal-a')
    expect(
      chatSideChannelKey({
        groupOpen: false,
        goalId: 'goal-a',
        mode: 'tutor',
        conversationId: 'conv-a',
      }),
    ).toBe('conv:conv-a')
  })

  it('还没有会话时退回声部，不能把不同空态串在一起', () => {
    expect(
      chatSideChannelKey({
        groupOpen: false,
        goalId: null,
        mode: 'designer',
        conversationId: null,
      }),
    ).toBe('voice:designer')
  })
})

describe('聊天副栏目标覆盖', () => {
  const deliveryA: ChatSideTarget = {
    kind: 'delivery',
    payload: { type: 'doc', nodeId: 'node-a', path: '目标/节点/教学', title: 'A' },
  }
  const deliveryB: ChatSideTarget = {
    kind: 'delivery',
    payload: { type: 'ws', path: 'docs/goal/workspace/a.ts', nodeId: 'node-b', title: 'a.ts' },
  }

  it('同一个通道再次打开直接覆盖，不保留旧页面', () => {
    const map = putChatSideTarget({}, 'conv:a', deliveryA)
    const next = putChatSideTarget(map, 'conv:a', deliveryB)
    expect(next['conv:a']).toEqual(deliveryB)
    expect(map['conv:a']).toEqual(deliveryA)
  })

  it('关闭只影响当前通道', () => {
    const map = putChatSideTarget(putChatSideTarget({}, 'conv:a', deliveryA), 'conv:b', deliveryB)
    const next = dropChatSideTarget(map, 'conv:a')
    expect(next['conv:a']).toBeUndefined()
    expect(next['conv:b']).toEqual(deliveryB)
  })

  it('不同交付有不同身份键，换页会重挂', () => {
    expect(chatSideTargetKey(deliveryA)).not.toBe(chatSideTargetKey(deliveryB))
    expect(chatSideTargetKey({ kind: 'agentSettings', agentId: 'tutor' })).toBe(
      'agentSettings:tutor',
    )
  })
})

describe('页签栏不再满宽', () => {
  it('顶栏页签容器按内容宽度排布，并保留最大可用宽度', () => {
    const css = readFileSync('src/styles/workspace.css', 'utf8')
    const block = css.match(/\.topbar-tabs > \*\s*\{[^}]*\}/)?.[0] ?? ''
    expect(block).toContain('width: fit-content')
    expect(block).toContain('max-width: 100%')
    expect(block).not.toMatch(/(^|\n)\s*width:\s*100%/)
  })

  it('容器自身不抢剩余宽度；右侧账号区靠 ml-auto 留在最右', () => {
    const chrome = readFileSync('src/components/learn/workspace/chrome.tsx', 'utf8')
    expect(chrome).toContain('topbar-tabs no-drag flex min-w-0 max-w-full flex-initial items-stretch self-stretch')
    expect(chrome).toContain('className="ml-auto flex shrink-0 items-center gap-1"')
  })
})

describe('聊天页接线', () => {
  it('聊天工作区用左右分栏宿主，交付项优先打开副栏', () => {
    const slot = readFileSync('src/components/learn/workspace/AgentSlot.tsx', 'utf8')
    expect(slot).toContain('<ChatSplitPane')
    expect(slot).toContain('<ChatSideContent')
    expect(slot).toContain('activeSideTarget')

    const delivery = readFileSync('src/components/agent/panel/DeliveryBlock.tsx', 'utf8')
    expect(delivery).toContain('useChatSideOpeners')
    expect(delivery).toContain('side.openDelivery')
    expect(delivery).toContain('openDelivered(f, goalId, onOpenFile)')
  })

  it('智能体设置进入副栏，不再替换中央对话', () => {
    const slot = readFileSync('src/components/learn/workspace/AgentSlot.tsx', 'utf8')
    const hook = readFileSync('src/components/learn/workspace/useChatSidePaneTargets.ts', 'utf8')
    expect(slot).toContain('useChatSidePaneTargets')
    expect(slot).not.toContain('settingsAgent ? (')
    expect(hook).toContain("kind: 'agentSettings'")
  })

  it('参考来源也进副栏；副栏提供「在标签页打开」出口', () => {
    const delivery = readFileSync('src/components/agent/panel/DeliveryBlock.tsx', 'utf8')
    expect(delivery).toContain("side.openDelivery({ type: 'web'")
    const sideView = readFileSync(
      'src/components/learn/workspace/ChatSideDeliveryView.tsx',
      'utf8',
    )
    expect(sideView).toContain('PanelRightClose')
    expect(sideView).toContain('ExternalLink')
    expect(sideView).toContain('onOpenTab={onOpenTab && ref')
  })

  it('副栏进出场有平移动画，收起按钮在左上角', () => {
    const split = readFileSync('src/components/agent/panel/ChatSplitPane.tsx', 'utf8')
    const hook = readFileSync('src/components/learn/workspace/useChatSidePaneTargets.ts', 'utf8')
    const css = readFileSync('src/styles/workspace.css', 'utf8')
    expect(split).toContain('moji-chat-side-in')
    expect(split).toContain('moji-chat-side-out')
    expect(hook).toContain('CHAT_SIDE_EXIT_MS')
    expect(css).toContain('@keyframes moji-chat-side-in')
    expect(css).toContain('@keyframes moji-chat-side-out')
    expect(css).toMatch(/\.moji-chat-side-in[^}]*200ms/)
    expect(css).toMatch(/\.moji-chat-side-out[^}]*200ms/)
    expect(CHAT_SIDE_EXIT_MS).toBe(220)
  })

  it('消息列表与输入框共用 800px 列宽，消息列表保持透明', () => {
    const agentPanel = readFileSync('src/components/agent/AgentPanel.tsx', 'utf8')
    const groupPanel = readFileSync('src/components/agent/panel/GroupChatPanel.tsx', 'utf8')
    const css = readFileSync('src/styles/workspace.css', 'utf8')

    expect(css).toMatch(/\.moji-chat-column\s*\{[^}]*max-width:\s*800px/)
    expect(css).toMatch(/\.moji-chat-column\s*\{[^}]*margin-inline:\s*auto/)
    expect(css).not.toContain('.moji-chat-message-bg')

    expect(agentPanel).toContain('moji-chat-column pt-5')
    expect(agentPanel).toContain('moji-chat-column shrink-0 pb-3 pt-0')
    expect(agentPanel).not.toContain('moji-chat-message-bg')
    expect(agentPanel).not.toContain('backdrop-brightness')

    expect(groupPanel).toContain('moji-chat-column flex min-h-full flex-col py-4')
    expect(groupPanel).toContain('moji-chat-column shrink-0 pb-3')
    expect(groupPanel).not.toContain('moji-chat-message-bg')
    expect(groupPanel).not.toContain('backdrop-brightness')
  })
})
