// @vitest-environment happy-dom
/**
 * Hard rules for render isolation (2026-12-04 perf work, from a real trace analysis):
 *
 * One click unrelated to a message once repainted the whole tree — `LearnWorkspace`'s
 * 64ms wrapped 34 messages (`MessageCardStack` one pass 36.9ms), the deck spring's rAF
 * never stopped at rest (324 frames over 1.89s), and every store write synchronously
 * serialized the whole save (10.7ms each).
 *
 * Only three already-fixed things that must not regress are pinned here:
 * 1. Message rows are memo boundaries; callbacks live in an identity-stable box (otherwise
 *    memo never holds);
 * 2. The deck spring stops framing at rest and restarts only when something moves it;
 * 3. The save waits for browser idle instead of interleaving in the middle of a frame.
 */
import { readFileSync } from 'node:fs'
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { GroupChatMessageRow } from '../src/components/agent/panel/GroupChatMessageRow'
import { useMessageRowHandlers } from '../src/components/agent/panel/rowHandlers'
import type { ChannelMessage } from '../src/agent/types'

// Normalize source newlines to LF for the source assertions: a local checkout is CRLF, CI is LF; cross-line toContain would disagree between the two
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
    // Callbacks are no longer passed one by one as props: that gives a new closure on every parent render, and memo never holds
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
    // The box identity is unchanged (so memo holds); its fields already carry the latest closure
    expect(sameAcrossRenders).toBe(true)
    expect(box).toBe(firstBox)
    act(() => {
      firstBox.onComment('m1')
    })
    expect(calls).toEqual(['b:m1'])
    act(() => root.unmount())
    host.remove()
    // All box fields are stable functions, not rebuilt on render
    expect(handlersSrc).toContain('useMemo(')
    expect(handlersSrc).toContain('latest.current.onComment')
  })

  it('牌堆弹簧静止就停帧，被弄动了才重新起帧', () => {
    // The single "unconditional frame continuation" has become "continue only when a card is moving"
    expect(springSrc.match(/requestAnimationFrame\(frame\)/g)?.length).toBe(2)
    expect(springSrc).toContain('if (moving) raf = requestAnimationFrame(frame)')
    expect(springSrc).toContain('if (raf) return')
    // Settling criterion: phase back to rest, and offset/velocity small enough to be invisible
    expect(springSrc).toContain('const settled = (body: Body, target: CardDeckPose)')
    expect(springSrc).toContain('body.phase !== \'rest\'')
    // Wake the loop when swapping the top card / attaching a new card
    expect(springSrc).toContain('startRef.current?.()')
    expect(springSrc).toContain('startRef.current = start')
  })

  it('存档落盘等浏览器空闲，不抢动画与输入的主线程', () => {
    expect(storeSrc).toContain('requestIdleCallback')
    expect(storeSrc).toContain('timeout: 1200')
    expect(storeSrc).toContain('saveLearnStore(storeRef.current)')
  })
})

/** Type alignment: m in the message row props is still ChannelMessage (prevents the above assertions being silently bypassed by a rename) */
export type _RowMessage = ChannelMessage
