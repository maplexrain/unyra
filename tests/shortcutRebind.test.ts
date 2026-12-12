// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  refreshShortcuts,
  resetShortcut,
  setShortcut,
  subscribeShortcut,
  subscribeShortcutBindings,
} from '../src/lib/shortcuts'

function press(combo: { key: string; ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean }): void {
  document.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: combo.key,
      ctrlKey: Boolean(combo.ctrl),
      shiftKey: Boolean(combo.shift),
      altKey: Boolean(combo.alt),
      metaKey: Boolean(combo.meta),
      bubbles: true,
      cancelable: true,
    }),
  )
  document.dispatchEvent(
    new KeyboardEvent('keyup', {
      key: combo.key,
      ctrlKey: Boolean(combo.ctrl),
      shiftKey: Boolean(combo.shift),
      altKey: Boolean(combo.alt),
      metaKey: Boolean(combo.meta),
      bubbles: true,
      cancelable: true,
    }),
  )
}

describe('快捷键改键后旧组合失效', () => {
  beforeEach(() => {
    localStorage.clear()
    refreshShortcuts()
  })

  it('setShortcut 之后旧组合不再触发，新组合触发', () => {
    let fired = 0
    const unsubscribe = subscribeShortcut('doc.find', { down: () => (fired += 1) })
    try {
      press({ key: 'f', ctrl: true })
      expect(fired).toBe(1)

      expect(setShortcut('doc.find', 'Ctrl+Shift+F').ok).toBe(true)
      press({ key: 'f', ctrl: true })
      expect(fired).toBe(1)
      press({ key: 'f', ctrl: true, shift: true })
      expect(fired).toBe(2)
    } finally {
      unsubscribe()
      resetShortcut('doc.find')
    }
  })

  it('when 返回 false 时不吃键：不 preventDefault，也不触发 down', () => {
    let fired = 0
    const unsubscribe = subscribeShortcut('doc.find', {
      when: (e) => !e.shiftKey,
      down: () => (fired += 1),
    })
    try {
      const passthrough = new KeyboardEvent('keydown', {
        key: 'f',
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      document.dispatchEvent(passthrough)
      expect(passthrough.defaultPrevented).toBe(false)
      expect(fired).toBe(0)

      const consumed = new KeyboardEvent('keydown', {
        key: 'f',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
      document.dispatchEvent(consumed)
      expect(consumed.defaultPrevented).toBe(true)
      expect(fired).toBe(1)
    } finally {
      unsubscribe()
    }
  })

  it('截图改键后把新组合同步给系统级热键，重置再同步回 F1', () => {
    const calls: string[] = []
    const setScreenshotShortcut = vi.fn(async (combo: string) => {
      calls.push(combo)
      return { ok: true }
    })
    ;(window as unknown as { mojiNative?: unknown }).mojiNative = {
      tools: { setScreenshotShortcut },
    }
    try {
      expect(setShortcut('tools.screenshot', 'Ctrl+Shift+U').ok).toBe(true)
      expect(calls).toEqual(['Ctrl+Shift+U'])
      resetShortcut('tools.screenshot')
      expect(calls.at(-1)).toBe('F1')
    } finally {
      delete (window as unknown as { mojiNative?: unknown }).mojiNative
      resetShortcut('tools.screenshot')
    }
  })

  it('改键/重置会通知展示层刷新快捷键徽标', () => {
    let notified = 0
    const unsubscribe = subscribeShortcutBindings(() => (notified += 1))
    try {
      expect(setShortcut('tools.screenshot', 'Ctrl+Shift+U').ok).toBe(true)
      expect(notified).toBeGreaterThan(0)
      const beforeReset = notified
      resetShortcut('tools.screenshot')
      expect(notified).toBeGreaterThan(beforeReset)
    } finally {
      unsubscribe()
      resetShortcut('tools.screenshot')
    }
  })

  it('其他 id 改键后，原本属于它的旧组合不会被误触发', () => {
    let fired = 0
    const unsubscribe = subscribeShortcut('doc.find', { down: () => (fired += 1) })
    try {
      expect(setShortcut('doc.replace', 'Ctrl+Shift+Q').ok).toBe(true)
      press({ key: 'f', ctrl: true })
      expect(fired).toBe(1)
    } finally {
      unsubscribe()
      resetShortcut('doc.replace')
    }
  })
})
