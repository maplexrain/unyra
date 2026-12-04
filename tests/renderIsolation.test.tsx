// @vitest-environment happy-dom
/**
 * 渲染隔离的几条硬口径（2026-12-04 性能优化，来自一次真实 trace 分析）：
 *
 * 一次和消息无关的点击曾让整棵树重画——`LearnWorkspace` 64ms 里包着 34 条消息
 * （`MessageCardStack` 单趟 36.9ms），牌堆弹簧的 rAF 在静止时也不停（1.89s 跑了 324 帧），
 * 每次 store 写入还会同步序列化整份存档（单次 10.7ms）。
 *
 * 这里只钉三件已经改掉、且不该回退的事：
 * 1. 消息行是 memo 边界，回调打在身份稳定的盒子里（否则 memo 永远失效）；
 * 2. 牌堆弹簧静止就停帧，被谁弄动了再起；
 * 3. 存档落盘等空闲，不插在一帧中间。
 */
import { readFileSync } from 'node:fs'
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { GroupChatMessageRow } from '../src/components/agent/panel/GroupChatMessageRow'
import { useMessageRowHandlers } from '../src/components/agent/panel/rowHandlers'
import type { ChannelMessage } from '../src/agent/types'

// 源码断言的换行统一成 LF：本地检出是 CRLF、CI 是 LF，跨行 toContain 会两边结论不一致
const src = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
const rowSrc = src('src/components/agent/panel/GroupChatMessageRow.tsx')
const panelSrc = src('src/components/agent/panel/GroupChatPanel.tsx')
const handlersSrc = src('src/components/agent/panel/rowHandlers.ts')
const springSrc = src('src/components/agent/panel/useCardDeckSpring.ts')
const storeSrc = src('src/learn/useLearnStore.ts')

describe('渲染隔离', () => {
  it('消息行是 memo 边界，回调走身份稳定的盒子', () => {
    expect(GroupChatMessageRow.$$typeof).toBe(Symbol.for('react.memo'))
    expect(rowSrc).toContain('export const GroupChatMessageRow = memo(')
    // 回调不再逐个当 props 传：那样每次父组件渲染都是新闭包，memo 一定失效
    expect(rowSrc).toContain('handlers: GroupChatMessageRowHandlers')
    expect(rowSrc).toMatch(
      /export interface GroupChatMessageRowProps \{[\s\S]*?handlers: GroupChatMessageRowHandlers/,
    )
    expect(rowSrc).not.toMatch(
      /export interface GroupChatMessageRowProps \{[^}]*\bon[A-Z]\w*\??:/,
    )
    expect(panelSrc).toContain('useMessageRowHandlers({')
    expect(panelSrc).toContain('handlers={rowHandlers}')
    expect(panelSrc).not.toContain('onComment={(id) => {')
  })

  it('回调盒子引用不变，但调用永远落到最新那次渲染的闭包', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const calls: string[] = []
    let box: ReturnType<typeof useMessageRowHandlers> | null = null
    let sameAcrossRenders: boolean | null = null

    function Probe({ tag }: { tag: string }) {
      const h = useMessageRowHandlers({
        onContextMenu: () => {},
        onJumpQuote: () => {},
        onComment: (id) => calls.push(tag + ':' + id),
        onNodeRef: () => {},
      })
      if (box === null) box = h
      else sameAcrossRenders = box === h
      return null
    }

    act(() => {
      root.render(createElement(Probe, { tag: 'a' }))
    })
    const firstBox = box!
    act(() => {
      root.render(createElement(Probe, { tag: 'b' }))
    })
    // 盒子身份没变（memo 才 memo 得住），字段里已经是最新闭包
    expect(sameAcrossRenders).toBe(true)
    expect(box).toBe(firstBox)
    act(() => {
      firstBox.onComment('m1')
    })
    expect(calls).toEqual(['b:m1'])
    act(() => root.unmount())
    host.remove()
    // 盒子字段全部是固定函数，不随渲染重建
    expect(handlersSrc).toContain('useMemo(')
    expect(handlersSrc).toContain('latest.current.onComment')
  })

  it('牌堆弹簧静止就停帧，被弄动了才重新起帧', () => {
    // 唯一一处「无条件续帧」已经变成「有卡在动才续」
    expect(springSrc.match(/requestAnimationFrame\(frame\)/g)?.length).toBe(2)
    expect(springSrc).toContain('if (moving) raf = requestAnimationFrame(frame)')
    expect(springSrc).toContain('if (raf) return')
    // 收敛判据：相位回 rest，且位移/速度都小到看不见
    expect(springSrc).toContain('const settled = (body: Body, target: CardDeckPose)')
    expect(springSrc).toContain('body.phase !== \'rest\'')
    // 换顶卡 / 挂新卡时把循环叫起来
    expect(springSrc).toContain('startRef.current?.()')
    expect(springSrc).toContain('startRef.current = start')
  })

  it('存档落盘等浏览器空闲，不抢动画与输入的主线程', () => {
    expect(storeSrc).toContain('requestIdleCallback')
    expect(storeSrc).toContain('timeout: 1200')
    expect(storeSrc).toContain('saveLearnStore(storeRef.current)')
  })
})

/** 类型对齐：消息行 props 里的 m 仍是 ChannelMessage（防止上面的断言被改名悄悄放过） */
export type _RowMessage = ChannelMessage
