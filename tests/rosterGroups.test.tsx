// @vitest-environment happy-dom
/**
 * Global group list in the agent roster:
 * - every goal-bound group chat and every independent group is listed, in a stable order;
 * - switching the active goal only moves the active highlight, never removes/renames entries;
 * - clicking a group entry calls the open handler with that group id.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import {
  hydrateGroupChat,
  ensureGroupChat,
  getGroupChat,
  getGroupChatMessages,
  getGroupChats,
  appendGroupMessage,
  setGroupAvatar,
  deleteGroupChat,
} from '../src/learn/groupChat'
import { createGoalInStore } from '../src/learn/v4/goalOps'
import { buildRosterGroups } from '../src/components/learn/workspace/rosterGroups'
import { AgentRosterSidebar } from '../src/components/learn/agent-team/AgentRosterSidebar'
import type { GroupAvatarAgent } from '../src/components/learn/agent-team/GroupAvatarStack'
import type { LearnStore } from '../src/learn/types'

const roots: Array<ReturnType<typeof createRoot>> = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
})

const sampleAgents: GroupAvatarAgent[] = [
  { id: 'tutor', name: '导师龟' },
  { id: 'examiner', name: '做题龟' },
  { id: 'designer', name: '设计龟' },
]

async function storeWithGlobalGroups(): Promise<{
  store: LearnStore
  firstGoalId: string
  secondGoalId: string
}> {
  let store: LearnStore = emptyLearnStore()
  const first = createGoalInStore(store, { title: '高等数学' })
  if (!first.ok) throw new Error(first.error)
  store = first.store
  const second = createGoalInStore(store, { title: '线性代数' })
  if (!second.ok) throw new Error(second.error)
  store = second.store
  ensureGroupChat({ id: 'grp-independent', name: '自由讨论组', goalId: null, agentIds: [] })
  return { store, firstGoalId: first.goal.id, secondGoalId: second.goal.id }
}

describe('全局群聊列表（智能体列表）', () => {
  beforeEach(async () => {
    await hydrateGroupChat(null)
  })

  it('列出所有目标群聊和独立群聊；切换目标只改变高亮，不改变列表条目与顺序', async () => {
    const { store, firstGoalId, secondGoalId } = await storeWithGlobalGroups()
    appendGroupMessage({
      id: 'm1',
      kind: 'group',
      direction: 'in',
      from: { kind: 'role', id: 'tutor', name: '导师龟' },
      to: { kind: 'group', id: secondGoalId, name: '线性代数' },
      text: '线代作业已完成',
      ts: 1000,
      groupId: secondGoalId,
      goalId: secondGoalId,
    })

    const firstActive = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: firstGoalId,
      groupActive: true,
    })
    const secondActive = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: secondGoalId,
      groupActive: true,
    })

    expect(firstActive.map((g) => g.name)).toEqual(['线性代数', '高等数学', '自由讨论组'])
    expect(secondActive.map((g) => g.name)).toEqual(['线性代数', '高等数学', '自由讨论组'])
    expect(firstActive.map((g) => g.goalId)).toEqual([secondGoalId, firstGoalId, null])
    expect(firstActive.filter((g) => g.active).map((g) => g.id)).toEqual([firstGoalId])
    expect(secondActive.filter((g) => g.active).map((g) => g.id)).toEqual([secondGoalId])
    expect(secondActive.find((g) => g.id === secondGoalId)?.preview).toContain('线代作业已完成')

    // When an agent/direct chat is visible, no group row is active.
    const directVisible = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: secondGoalId,
      groupActive: false,
    })
    expect(directVisible.some((g) => g.active)).toBe(false)
  })

  it('群聊与目标分组各自按最后一条消息时间倒序排列，新消息到来后顺序跟随更新', async () => {
    const { store, firstGoalId, secondGoalId } = await storeWithGlobalGroups()
    ensureGroupChat({ id: 'grp-morning', name: '晨读打卡', goalId: null, agentIds: [] })

    const append = (id: string, groupId: string, ts: number) => {
      appendGroupMessage({
        id,
        kind: 'group',
        direction: 'in',
        from: { kind: 'role', id: 'tutor', name: '导师龟' },
        to: { kind: 'group', id: groupId, name: groupId },
        text: `消息 ${id}`,
        ts,
        groupId,
        goalId: groupId === firstGoalId || groupId === secondGoalId ? groupId : undefined,
      })
    }
    append('m-goal-1', firstGoalId, 5000)
    append('m-goal-2', secondGoalId, 6000)
    append('m-ind-1', 'grp-independent', 3000)
    append('m-ind-2', 'grp-morning', 8000)

    const build = () =>
      buildRosterGroups({
        store,
        records: getGroupChats(),
        messages: getGroupChatMessages(),
        agents: sampleAgents,
        activeGroupId: null,
        groupActive: false,
      })

    const first = build()
    expect(first.map((g) => g.name)).toEqual(['晨读打卡', '线性代数', '高等数学', '自由讨论组'])
    expect(first.filter((g) => !g.goalId).map((g) => g.name)).toEqual(['晨读打卡', '自由讨论组'])
    expect(first.filter((g) => g.goalId).map((g) => g.name)).toEqual(['线性代数', '高等数学'])
    expect(first.find((g) => g.id === 'grp-morning')?.lastMessageAt).toBe(8000)
    expect(first.find((g) => g.id === firstGoalId)?.lastMessageAt).toBe(5000)

    // A newer message in the math goal moves it ahead of the linear-algebra goal.
    append('m-goal-3', firstGoalId, 9000)
    const second = build()
    expect(second.filter((g) => g.goalId).map((g) => g.name)).toEqual(['高等数学', '线性代数'])
    expect(second.filter((g) => !g.goalId).map((g) => g.name)).toEqual(['晨读打卡', '自由讨论组'])
    expect(second.find((g) => g.id === firstGoalId)?.lastMessageAt).toBe(9000)
  })

  it('智能体列表并列渲染全部全局群聊，点击目标群聊触发打开/切换回调', async () => {
    const { store, firstGoalId, secondGoalId } = await storeWithGlobalGroups()
    const groups = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: firstGoalId,
      groupActive: true,
    })
    const onOpenGroupChat = vi.fn()
    const onOpenGroupSettings = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'tutor',
          onSelectMode: () => {},
          activeGoalTitle: null,
          voiceStats: {},
          groups,
          groupAgents: sampleAgents,
          onOpenGroupChat,
          onOpenGroupSettings,
        }),
      )
    })

    const groupCards = [...host.querySelectorAll<HTMLElement>('[data-agent-group="true"]')]
    // Grouped order: 群聊 (independent) → 目标 (goal-bound, goal order).
    expect(groupCards.map((el) => el.textContent)).toEqual([
      expect.stringContaining('自由讨论组'),
      expect.stringContaining('高等数学'),
      expect.stringContaining('线性代数'),
    ])
    expect(groupCards[0]?.getAttribute('aria-current')).toBeNull()
    expect(groupCards[1]?.getAttribute('aria-current')).toBe('true')
    // The three built-in sections are visible: 群聊 / 目标 / 智能体.
    const sectionKinds = [...host.querySelectorAll<HTMLElement>('[data-agent-section]')].map((el) =>
      el.getAttribute('data-section-kind'),
    )
    expect(sectionKinds).toEqual(['chat', 'goal', 'agents'])
    expect(host.textContent).toContain('群聊')
    expect(host.textContent).toContain('目标')
    expect(host.textContent).not.toContain('有目标的群聊')
    expect(host.textContent).toContain('智能体')
    // Default group headers carry SVG icons; group items themselves stay icon-free.
    for (const kind of ['chat', 'goal', 'agents']) {
      const section = host.querySelector<HTMLElement>(`[data-agent-section][data-section-kind="${kind}"]`)!
      const icon = section.querySelector<HTMLElement>('[data-agent-section-toggle] [data-agent-section-icon]')
      expect(icon?.querySelector('svg')).not.toBeNull()
    }
    expect(host.querySelector('[data-agent-group] [data-group-chat-glyph]')).toBeNull()
    expect(host.querySelector('[data-agent-group] [data-group-goal-glyph]')).toBeNull()
    // Agents remain listed alongside (not replaced by) the group chats.
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(3)

    const cardFor = (id: string) => host.querySelector<HTMLElement>(`[data-agent-group="true"][data-group-id="${id}"]`)!
    act(() => cardFor(secondGoalId).click())
    expect(onOpenGroupChat).toHaveBeenCalledWith(secondGoalId)
    act(() => cardFor('grp-independent').click())
    expect(onOpenGroupChat).toHaveBeenCalledWith('grp-independent')

    const avatar = cardFor(secondGoalId).querySelector<HTMLButtonElement>('[data-group-avatar]')
    expect(avatar).not.toBeNull()
    act(() => avatar!.click())
    expect(onOpenGroupSettings).toHaveBeenCalledWith(secondGoalId)
    expect(onOpenGroupChat).toHaveBeenCalledTimes(2)
  })

  it('分组可以折叠和展开：内容保持挂载并用连续高度过渡收起，记住折叠状态', async () => {
    localStorage.clear()
    const { store } = await storeWithGlobalGroups()
    const groups = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: null,
      groupActive: false,
    })
    const render = () => {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      roots.push(root)
      act(() => {
        root.render(
          createElement(AgentRosterSidebar, {
            mode: 'tutor',
            onSelectMode: () => {},
            activeGoalTitle: null,
            voiceStats: {},
            groups,
            groupAgents: sampleAgents,
            onOpenGroupChat: () => {},
          }),
        )
      })
      return host
    }
    let host = render()
    const chatSection = host.querySelector<HTMLElement>('[data-agent-section][data-section-kind="chat"]')!
    const toggle = chatSection.querySelector<HTMLButtonElement>('[data-agent-section-toggle]')!
    const body = chatSection.querySelector<HTMLElement>('[data-agent-section-body]')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(chatSection.querySelectorAll('[data-agent-group="true"]')).toHaveLength(1)
    expect(body.getAttribute('aria-hidden')).toBe('false')
    expect(body.style.gridTemplateRows).toBe('1fr')
    expect(body.className).toContain('transition-[grid-template-rows,opacity]')

    act(() => toggle.click())
    expect(chatSection.getAttribute('data-section-collapsed')).toBe('true')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    // Content stays mounted for the height/opacity transition, clipped and non-interactive.
    expect(chatSection.querySelectorAll('[data-agent-group="true"]')).toHaveLength(1)
    expect(body.getAttribute('aria-hidden')).toBe('true')
    expect(body.hasAttribute('inert')).toBe(true)
    expect(body.style.gridTemplateRows).toBe('0fr')
    expect(body.style.opacity).toBe('0')
    // Other sections stay expanded and visible.
    const goalSection = host.querySelector<HTMLElement>('[data-agent-section][data-section-kind="goal"]')!
    const goalBody = goalSection.querySelector<HTMLElement>('[data-agent-section-body]')!
    expect(goalSection.querySelectorAll('[data-agent-group="true"]')).toHaveLength(2)
    expect(goalBody.style.gridTemplateRows).toBe('1fr')
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(3)

    // Collapsed state survives a remount (localStorage).
    act(() => roots.pop()!.unmount())
    host.remove()
    host = render()
    const remountedChat = host.querySelector<HTMLElement>('[data-agent-section][data-section-kind="chat"]')!
    const remountedBody = remountedChat.querySelector<HTMLElement>('[data-agent-section-body]')!
    expect(remountedChat.getAttribute('data-section-collapsed')).toBe('true')
    expect(remountedChat.querySelectorAll('[data-agent-group="true"]')).toHaveLength(1)
    expect(remountedBody.style.gridTemplateRows).toBe('0fr')
    const remountToggle = remountedChat.querySelector<HTMLButtonElement>('[data-agent-section-toggle]')!
    act(() => remountToggle.click())
    expect(remountedBody.style.gridTemplateRows).toBe('1fr')
    expect(remountedBody.style.opacity).toBe('1')
  })

  it('智能体列表标题行显示无文字的创建目标和创建群聊按钮，并在确认后创建', async () => {
    const { store } = await storeWithGlobalGroups()
    const groups = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: null,
      groupActive: false,
    })
    const onCreateGoal = vi.fn()
    const onCreateGroupChat = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'tutor',
          onSelectMode: () => {},
          activeGoalTitle: null,
          voiceStats: {},
          groups,
          groupAgents: sampleAgents,
          onOpenGroupChat: () => {},
          onCreateGoal,
          onCreateGroupChat,
        }),
      )
    })

    const actions = host.querySelector<HTMLElement>('[data-roster-create-actions]')
    expect(actions).not.toBeNull()
    // The create buttons live in the header row together with the collapse button, with no text label.
    const header = actions?.closest('header')
    expect(header).not.toBeNull()
    expect(header?.querySelector('button[data-collapse-roster]')).not.toBeNull()
    const goalButton = actions?.querySelector<HTMLButtonElement>('button[data-create-goal]')
    const groupButton = actions?.querySelector<HTMLButtonElement>('button[data-create-group-chat]')
    expect(goalButton?.querySelector('svg[data-create-goal-glyph]')).toBeTruthy()
    expect(groupButton?.querySelector('svg[data-create-group-glyph]')).toBeTruthy()
    expect(goalButton?.textContent?.trim()).toBe('')
    expect(groupButton?.textContent?.trim()).toBe('')
    expect(goalButton?.getAttribute('aria-label')).toBe('新建目标')
    expect(groupButton?.getAttribute('aria-label')).toBe('新建群聊')

    const confirmDialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]')
    const confirmButton = (dialog: HTMLElement) =>
      [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('↵'))!

    act(() => goalButton!.click())
    expect(onCreateGoal).not.toHaveBeenCalled()
    expect(confirmDialog()?.textContent).toContain('学习目标')
    act(() => confirmButton(confirmDialog()!).click())
    expect(onCreateGoal).toHaveBeenCalledTimes(1)

    act(() => groupButton!.click())
    expect(onCreateGroupChat).not.toHaveBeenCalled()
    expect(confirmDialog()?.textContent).toContain('独立')
    act(() => confirmButton(confirmDialog()!).click())
    expect(onCreateGroupChat).toHaveBeenCalledTimes(1)
  })

  it('右键菜单精简创建智能体项，去掉导入智能体并提供创建目标和创建群聊', async () => {
    const { store } = await storeWithGlobalGroups()
    const groups = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: null,
      groupActive: false,
    })
    const onCreateGoal = vi.fn()
    const onCreateGroupChat = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'tutor',
          onSelectMode: () => {},
          activeGoalTitle: null,
          voiceStats: {},
          groups,
          groupAgents: sampleAgents,
          onOpenGroupChat: () => {},
          onCreateGoal,
          onCreateGroupChat,
        }),
      )
    })
    const aside = host.querySelector('aside')!
    act(() => {
      aside.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 60 }))
    })
    const menu = host.querySelector<HTMLElement>('[data-agent-list-menu]')
    expect(menu).not.toBeNull()
    expect(menu?.textContent).not.toContain('外部智能体，跟随用户数据存储')
    expect(menu?.textContent).not.toContain('导入智能体')
    const createGoalItem = menu?.querySelector<HTMLButtonElement>('[data-list-menu-create-goal]')
    const createGroupItem = menu?.querySelector<HTMLButtonElement>('[data-list-menu-create-group]')
    const createAgentGroupItem = menu?.querySelector<HTMLButtonElement>('[data-list-menu-create-agent-group]')
    expect(createGoalItem?.textContent).toContain('创建目标')
    expect(createGroupItem?.textContent).toContain('创建群聊')
    expect(createAgentGroupItem?.textContent).toContain('创建分组')
    expect(menu?.querySelectorAll('[role="menuitem"]')).toHaveLength(4)

    act(() => createGoalItem!.click())
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')
    expect(dialog).not.toBeNull()
    expect(onCreateGoal).not.toHaveBeenCalled()
    const confirm = [...dialog!.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('↵'),
    )!
    act(() => confirm.click())
    expect(onCreateGoal).toHaveBeenCalledTimes(1)
  })

  it('右键群聊项可打开群聊设置或经确认后删除群聊', async () => {
    const { store } = await storeWithGlobalGroups()
    const groups = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: null,
      groupActive: false,
    })
    const onOpenGroupSettings = vi.fn()
    const onDeleteGroupChat = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'tutor',
          onSelectMode: () => {},
          activeGoalTitle: null,
          voiceStats: {},
          groups,
          groupAgents: sampleAgents,
          onOpenGroupChat: () => {},
          onOpenGroupSettings,
          onDeleteGroupChat,
        }),
      )
    })
    const item = host.querySelector<HTMLElement>('[data-agent-group="true"]')!
    const groupId = item.getAttribute('data-group-id')!
    act(() => {
      item.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 80, clientY: 90 }))
    })
    let menu = document.body.querySelector<HTMLElement>('[data-group-context-menu]')
    expect(menu).not.toBeNull()
    expect(menu?.textContent).toContain('打开群聊设置')
    expect(menu?.textContent).toContain('删除群聊')
    const settingsItem = [...menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
      b.textContent?.includes('打开群聊设置'),
    )!
    act(() => settingsItem.click())
    expect(onOpenGroupSettings).toHaveBeenCalledWith(groupId)
    expect(document.body.querySelector('[data-group-context-menu]')).toBeNull()

    act(() => {
      item.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 80, clientY: 90 }))
    })
    menu = document.body.querySelector<HTMLElement>('[data-group-context-menu]')
    const deleteItem = [...menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
      b.textContent?.includes('删除群聊'),
    )!
    act(() => deleteItem.click())
    const dialog = document.body.querySelector<HTMLElement>('[role="alertdialog"]')
    expect(dialog).not.toBeNull()
    expect(onDeleteGroupChat).not.toHaveBeenCalled()
    const confirm = [...dialog!.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('↵'),
    )!
    act(() => confirm.click())
    expect(onDeleteGroupChat).toHaveBeenCalledWith(groupId)
  })

  it('右键列表可创建分组；智能体右键“加入分组”悬浮展开分组二级菜单并移入分组', async () => {
    localStorage.clear()
    const { store } = await storeWithGlobalGroups()
    const groups = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: null,
      groupActive: false,
    })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'tutor',
          onSelectMode: () => {},
          activeGoalTitle: null,
          voiceStats: {},
          groups,
          groupAgents: sampleAgents,
          onOpenGroupChat: () => {},
          onCreateGoal: () => {},
          onCreateGroupChat: () => {},
        }),
      )
    })

    // 1. Right-click empty list area → 创建分组 → enter name → confirm
    const aside = host.querySelector('aside')!
    act(() => {
      aside.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 30, clientY: 40 }))
    })
    const createAgentGroupItem = host.querySelector<HTMLButtonElement>('[data-list-menu-create-agent-group]')!
    act(() => createAgentGroupItem.click())
    const dialog = document.querySelector<HTMLElement>('[data-agent-group-dialog]')
    expect(dialog).not.toBeNull()
    const input = dialog!.querySelector<HTMLInputElement>('[data-agent-group-name-input]')!
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, '学习小组')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => dialog!.querySelector<HTMLButtonElement>('[data-agent-group-create-confirm]')!.click())
    const customSection = host.querySelector<HTMLElement>('[data-agent-section][data-section-kind="custom"]')
    expect(customSection).not.toBeNull()
    expect(customSection!.textContent).toContain('学习小组')
    expect(customSection!.querySelector('[data-agent-section-icon]')).toBeNull()
    // Built-in sections sit above user-created groups.
    expect(
      [...host.querySelectorAll<HTMLElement>('[data-agent-section]')].map((el) => el.getAttribute('data-section-kind')),
    ).toEqual(['chat', 'goal', 'agents', 'custom'])

    // 2. Right-click agent → hover 加入分组 → submenu lists existing groups (智能体 + 学习小组)
    const tutorTab = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent?.includes('导师龟'))!
    act(() => {
      tutorTab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 60 }))
    })
    const joinGroup = document.body.querySelector<HTMLButtonElement>('[data-agent-context-join-group]')
    expect(joinGroup).not.toBeNull()
    expect(joinGroup!.textContent).toContain('加入分组')
    act(() => {
      joinGroup!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
    const submenu = document.body.querySelector<HTMLElement>('[data-agent-group-assign-submenu]')
    expect(submenu).not.toBeNull()
    const choices = [...submenu!.querySelectorAll<HTMLButtonElement>('[data-agent-group-choice]')]
    expect(choices.map((el) => el.textContent?.trim())).toEqual(['智能体', '学习小组'])

    // 3. Choose 学习小组 → agent leaves the default 智能体 section and appears under 学习小组
    const customChoice = choices.find((el) => el.textContent?.trim() === '学习小组')!
    act(() => customChoice.click())
    const customSectionAfter = host.querySelector<HTMLElement>('[data-agent-section][data-section-kind="custom"]')!
    expect(customSectionAfter.textContent).toContain('导师龟')
    const defaultSection = host.querySelector<HTMLElement>('[data-agent-section][data-section-kind="agents"]')!
    expect(defaultSection.textContent).not.toContain('导师龟')
    expect(defaultSection.querySelectorAll('[role="tab"]')).toHaveLength(2)
    expect(JSON.parse(localStorage.getItem('moji:agent-team:groups:v1')!).groups[0].name).toBe('学习小组')

    // 4. Right-click custom group header → 重命名 / 删除分组
    const customHeader = customSectionAfter.querySelector<HTMLButtonElement>('[data-agent-section-toggle]')!
    act(() => {
      customHeader.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 70, clientY: 80 }))
    })
    const groupMenu = document.body.querySelector<HTMLElement>('[data-agent-group-context-menu]')
    expect(groupMenu).not.toBeNull()
    const menuItems = [...groupMenu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    expect(menuItems.map((el) => el.textContent?.trim())).toEqual(['重命名', '删除分组'])
    act(() => groupMenu!.querySelector<HTMLButtonElement>('[data-agent-group-menu-rename]')!.click())
    const renameDialog = document.body.querySelector<HTMLElement>('[data-agent-group-dialog]')!
    expect(renameDialog.getAttribute('data-agent-group-dialog-mode')).toBe('rename')
    const renameInput = renameDialog.querySelector<HTMLInputElement>('[data-agent-group-name-input]')!
    expect(renameInput.value).toBe('学习小组')
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(renameInput, '数学组')
      renameInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => renameDialog.querySelector<HTMLButtonElement>('[data-agent-group-create-confirm]')!.click())
    const renamedSection = host.querySelector<HTMLElement>('[data-agent-section][data-section-kind="custom"]')!
    expect(renamedSection.textContent).toContain('数学组')
    expect(renamedSection.textContent).toContain('导师龟')
    expect(JSON.parse(localStorage.getItem('moji:agent-team:groups:v1')!).groups[0].name).toBe('数学组')

    act(() => {
      renamedSection
        .querySelector<HTMLButtonElement>('[data-agent-section-toggle]')!
        .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 70, clientY: 80 }))
    })
    act(() => document.body.querySelector<HTMLButtonElement>('[data-agent-group-menu-delete]')!.click())
    expect(host.querySelector('[data-agent-section][data-section-kind="custom"]')).toBeNull()
    // Group members fall back to the default 智能体 section after deleting the group.
    expect(defaultSection.textContent).toContain('导师龟')
    expect(defaultSection.querySelectorAll('[role="tab"]')).toHaveLength(3)
    expect(JSON.parse(localStorage.getItem('moji:agent-team:groups:v1')!).groups).toEqual([])
  })

  it('群聊记录支持头像字段，删除群聊时同时清理群记录与消息', async () => {
    await hydrateGroupChat(null)
    ensureGroupChat({ id: 'grp-del', name: '待删除群', goalId: null, agentIds: ['tutor'] })
    appendGroupMessage({
      id: 'gm1',
      kind: 'group',
      direction: 'in',
      from: { kind: 'user', id: 'u1', name: '我' },
      to: { kind: 'group', id: 'grp-del', name: '待删除群' },
      text: 'hello',
      ts: 1000,
      groupId: 'grp-del',
    })
    setGroupAvatar('grp-del', 'groups/grp-del/avatar-1.png')
    expect(getGroupChat('grp-del')?.avatar).toBe('groups/grp-del/avatar-1.png')
    expect(getGroupChatMessages().some((m) => m.groupId === 'grp-del')).toBe(true)

    deleteGroupChat('grp-del')
    expect(getGroupChat('grp-del')).toBeUndefined()
    expect(getGroupChatMessages().some((m) => m.groupId === 'grp-del')).toBe(false)
  })
})
