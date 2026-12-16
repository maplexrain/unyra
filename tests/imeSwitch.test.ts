// @vitest-environment happy-dom
/**
 * Unit tests for Vim IME auto-switch (lib/imeSwitch): pins the state machine "normal mode
 * switches to English passthrough, insert mode restores the original IME", plus three no-op
 * paths (vim off, toggle off, already English keyboard). The bridge is an injected fake — real
 * layout switching goes through screenHelper.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { onVimModeChanged, isVimImeSwitchEnabled, setVimImeSwitchEnabled } from '../src/lib/imeSwitch'
import { setVimEnabled } from '../src/lib/vimSettings'

/** HKL of a Chinese IME (low 16 bits = 0x0804 Simplified Chinese) */
const PINYIN_HKL = 0x08040804
const EN_US_HKL = 0x04090409

let currentHkl: number = PINYIN_HKL
const calls: Array<{ op: 'get' | 'set'; hkl?: number }> = []

// The test stub exposes only the two methods imeSwitch knows; the rest of the tools members are absent
;(window as any).mojiNative = {
  tools: {
    imeGetActive: async () => {
      calls.push({ op: 'get' })
      return currentHkl
    },
    imeSetActive: async (hkl: number) => {
      calls.push({ op: 'set', hkl })
      currentHkl = hkl
      return true
    },
  },
}

/** onVimModeChanged is fire-and-forget async: let microtasks and timers finish before asserting */
const settle = () => new Promise<void>((r) => setTimeout(r, 10))

beforeEach(() => {
  calls.length = 0
  currentHkl = PINYIN_HKL
  setVimEnabled(true)
  setVimImeSwitchEnabled(true)
})

describe('vim 输入法自动切换 (imeSwitch)', () => {
  it('缺省开启，且开关落盘后读回生效', () => {
    expect(isVimImeSwitchEnabled()).toBe(true)
    setVimImeSwitchEnabled(false)
    expect(isVimImeSwitchEnabled()).toBe(false)
    setVimImeSwitchEnabled(true)
    expect(isVimImeSwitchEnabled()).toBe(true)
  })

  it('进普通模式：记住当前输入法并切到英文直通；回插入模式恢复原输入法', async () => {
    onVimModeChanged(false) // Esc: normal mode
    await settle()
    expect(calls).toEqual([
      { op: 'get' },
      { op: 'set', hkl: EN_US_HKL },
    ])
    expect(currentHkl).toBe(EN_US_HKL)

    onVimModeChanged(true) // i: back to insert mode
    await settle()
    expect(calls[calls.length - 1]).toEqual({ op: 'set', hkl: PINYIN_HKL })
    expect(currentHkl).toBe(PINYIN_HKL)
  })

  it('本来就是英文键盘时不动（不多一次投递，也不覆盖「原输入法」的记忆）', async () => {
    currentHkl = EN_US_HKL
    onVimModeChanged(false)
    await settle()
    expect(calls).toEqual([{ op: 'get' }])
    onVimModeChanged(true)
    await settle()
    // If nothing was switched, don't restore blindly
    expect(calls).toEqual([{ op: 'get' }])
    expect(currentHkl).toBe(EN_US_HKL)
  })

  it('vim 没开启或开关关着时一律 no-op', async () => {
    setVimEnabled(false)
    onVimModeChanged(false)
    await settle()
    expect(calls).toEqual([])

    setVimEnabled(true)
    setVimImeSwitchEnabled(false)
    onVimModeChanged(false)
    await settle()
    expect(calls).toEqual([])
  })

  it('桥不在场（WebUI / 非 win32）时静默跳过', async () => {
    const stub = (window as any).mojiNative
    ;(window as any).mojiNative = undefined
    try {
      onVimModeChanged(false)
      await settle()
      expect(calls).toEqual([])
    } finally {
      ;(window as any).mojiNative = stub
    }
  })
})
