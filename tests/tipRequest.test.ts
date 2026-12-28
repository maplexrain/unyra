/**
 * Ephemeral sponsorship request in the group chat: only after the group's first message is a
 * day old, once per local day, gone after five minutes, render-only (never stored, never context).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChannelMessage } from '../src/agent/types'
import { appendGroupMessage, getGroupChatMessages, removeGroupMessage } from '../src/learn/groupChat'
import {
  TIP_REQUEST_TTL_MS,
  clearTipRequests,
  getTipRequestMessages,
  isTipRequestTestCommand,
  localDayKey,
  maybeRequestTipRequest,
  removeTipRequestMessage,
  triggerTipRequestNow,
} from '../src/learn/tipRequest'

function groupMessage(goalId: string, ts: number, id: string): ChannelMessage {
  return {
    id,
    kind: 'group',
    direction: 'in',
    from: { kind: 'user', id: 'u1', name: 'Maxwell' },
    to: { kind: 'group', id: 'group', name: 'Group' },
    text: 'hi',
    ts,
    goalId,
  }
}

afterEach(() => {
  clearTipRequests()
  vi.useRealTimers()
})

describe('tipRequest', () => {
  it('群聊首条消息不足一天时不出现；满一天后打开就出现一条导师龟的打赏请求，当天只出现一次', () => {
    const goalId = 'g-tip-young'
    const now = new Date(2026, 11, 28, 10, 0, 0).getTime()
    // 首次打开：群聊刚建立不到一天
    expect(maybeRequestTipRequest(goalId, [groupMessage(goalId, now - 60 * 60 * 1000, 'm1')], now)).toBe(false)
    expect(getTipRequestMessages()).toHaveLength(0)

    // 一天后再次打开：出现，且是导师龟发的群消息
    const nextDay = now + 24 * 60 * 60 * 1000
    expect(maybeRequestTipRequest(goalId, [groupMessage(goalId, now - 60 * 60 * 1000, 'm1')], nextDay)).toBe(true)
    const list = getTipRequestMessages().filter((m) => m.goalId === goalId)
    expect(list).toHaveLength(1)
    const tip = list[0]!
    expect(tip.tipRequest).toBe(true)
    expect(tip.kind).toBe('group')
    expect(tip.from.kind).toBe('role')
    expect(tip.from.id).toBe('tutor')
    expect(tip.text.length).toBeGreaterThan(0)
    expect(getGroupChatMessages().some((m) => m.id === tip.id)).toBe(false)

    // 同一天再次打开：不再生成
    expect(maybeRequestTipRequest(goalId, [groupMessage(goalId, now - 60 * 60 * 1000, 'm1')], nextDay + 3600_000)).toBe(false)
    expect(getTipRequestMessages().filter((m) => m.goalId === goalId)).toHaveLength(1)

    // 第二天：再出现一次
    const twoDays = nextDay + 24 * 60 * 60 * 1000
    expect(maybeRequestTipRequest(goalId, [groupMessage(goalId, now - 60 * 60 * 1000, 'm1')], twoDays)).toBe(true)
    expect(getTipRequestMessages().filter((m) => m.goalId === goalId)).toHaveLength(1)
  })

  it('五分钟后自动删除（不落盘、不进群聊存储）', () => {
    vi.useFakeTimers()
    const goalId = 'g-tip-ttl'
    const now = new Date(2026, 11, 28, 10, 0, 0).getTime()
    vi.setSystemTime(now)
    expect(maybeRequestTipRequest(goalId, [groupMessage(goalId, now - 2 * 24 * 60 * 60 * 1000, 'm1')], now)).toBe(true)
    expect(getTipRequestMessages().filter((m) => m.goalId === goalId)).toHaveLength(1)

    vi.advanceTimersByTime(TIP_REQUEST_TTL_MS - 1)
    expect(getTipRequestMessages().filter((m) => m.goalId === goalId)).toHaveLength(1)
    vi.advanceTimersByTime(2)
    expect(getTipRequestMessages().filter((m) => m.goalId === goalId)).toHaveLength(0)
    // 自动删除之后当天不会再出现
    expect(maybeRequestTipRequest(goalId, [groupMessage(goalId, now - 2 * 24 * 60 * 60 * 1000, 'm1')], now + 10 * 60 * 1000)).toBe(false)
  })

  it('手动删除不会让当天再次出现', () => {
    const goalId = 'g-tip-manual'
    const now = new Date(2026, 11, 28, 10, 0, 0).getTime()
    const first = groupMessage(goalId, now - 2 * 24 * 60 * 60 * 1000, 'm1')
    expect(maybeRequestTipRequest(goalId, [first], now)).toBe(true)
    const tip = getTipRequestMessages().find((m) => m.goalId === goalId)!
    expect(removeTipRequestMessage(tip.id)).toBe(true)
    expect(removeTipRequestMessage(tip.id)).toBe(false)
    expect(getTipRequestMessages().filter((m) => m.goalId === goalId)).toHaveLength(0)
    expect(maybeRequestTipRequest(goalId, [first], now + 1000)).toBe(false)
  })

  it('localDayKey 按本地日历日生成 YYYY-MM-DD', () => {
    expect(localDayKey(new Date(2026, 0, 5, 23, 59, 0).getTime())).toBe('2026-01-05')
    expect(localDayKey(new Date(2026, 0, 6, 0, 1, 0).getTime())).toBe('2026-01-06')
  })

  it('测试命令 /test:donate 立即生成打赏请求，不受群龄和每日一次限制，也不写入当天账本', () => {
    const goalId = 'g-tip-test-cmd'
    const now = new Date(2026, 11, 28, 10, 0, 0).getTime()
    expect(isTipRequestTestCommand(' /test:donate ')).toBe(true)
    expect(isTipRequestTestCommand('/test:donate 你好')).toBe(false)

    expect(triggerTipRequestNow(goalId, now)).toBe(true)
    expect(getTipRequestMessages().filter((m) => m.goalId === goalId)).toHaveLength(1)
    expect(getTipRequestMessages().find((m) => m.goalId === goalId)?.tipRequest).toBe(true)

    // 再次触发会替换当前这一条，不会因为当天已展示过而拒绝
    expect(triggerTipRequestNow(goalId, now + 1000)).toBe(true)
    expect(getTipRequestMessages().filter((m) => m.goalId === goalId)).toHaveLength(1)
  })
})

describe('removeGroupMessage', () => {
  it('只从群聊可见列表删除：删根消息时一并移除其评论串，删评论只移除那一条', () => {
    const goalId = 'g-delete-test'
    const base = new Date(2026, 11, 28, 9, 0, 0).getTime()
    appendGroupMessage(groupMessage(goalId, base, 'root-1'))
    appendGroupMessage(groupMessage(goalId, base + 1000, 'other'))
    appendGroupMessage({ ...groupMessage(goalId, base + 2000, 'c1'), threadRootId: 'root-1' })
    appendGroupMessage({ ...groupMessage(goalId, base + 3000, 'c2'), threadRootId: 'root-1' })
    appendGroupMessage({ ...groupMessage(goalId, base + 4000, 'c3'), threadRootId: 'other' })

    expect(removeGroupMessage('c1')).toEqual(['c1'])
    expect(getGroupChatMessages().some((m) => m.id === 'c1')).toBe(false)
    expect(getGroupChatMessages().some((m) => m.id === 'c2')).toBe(true)

    // 删根：root-1 连同还剩的评论 c2 一起走；别的线程与普通消息不动
    expect(removeGroupMessage('root-1').sort()).toEqual(['c2', 'root-1'])
    const ids = getGroupChatMessages().map((m) => m.id)
    expect(ids).toContain('other')
    expect(ids).toContain('c3')
    expect(ids).not.toContain('root-1')
    expect(ids).not.toContain('c2')

    expect(removeGroupMessage('does-not-exist')).toEqual([])
  })
})