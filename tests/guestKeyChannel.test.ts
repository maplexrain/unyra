// @vitest-environment happy-dom
/**
 * Key channel for web tabs (shared/keyForward + renderer guestKeyBridge + the shortcut
 * module's forward list).
 *
 * The production incident: "all app shortcuts go mute when focus is in a web page". The
 * forward list was hard-coded in the main process, recognized only eight bare Ctrl combos,
 * and the payload carried a single key string (couldn't express Shift/Alt). The baseline here:
 * - both sides share one canonical combo form (consistent with src/lib/keyCombo);
 * - the forward list is computed from "currently registered bindings" and follows rebinds and
 *   registration changes;
 * - keys arriving back synthesize a KeyboardEvent with the same modifiers, dispatched to
 *   document, and the shortcut module claims as usual.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  canonicalComboOf,
  canonicalKeyOf,
  guestKeyPayloadOf,
  normalizeForwardList,
} from '../shared/keyForward'
import {
  __resetRuntime,
  forwardableCombos,
  resetAllShortcuts,
  setShortcut,
  subscribeShortcut,
} from '../src/lib/shortcuts'
import { attachGuestKeyBridge } from '../src/components/learn/workspace/guestKeyBridge'
import { fireDoubleMod, subscribeDoubleMod } from '../src/lib/doubleMod'

describe('主进程侧的组合串（shared/keyForward）', () => {
  it('Ctrl / Shift / Alt / Win 都进串，顺序与 keyCombo 一致', () => {
    expect(canonicalComboOf({ key: 'k', control: true })).toBe('Ctrl+K')
    expect(canonicalComboOf({ key: 'K', control: true, shift: true })).toBe('Ctrl+Shift+K')
    expect(canonicalComboOf({ key: 'r', alt: true })).toBe('Alt+R')
    expect(canonicalComboOf({ key: 'k', meta: true })).toBe('Win+K')
    expect(canonicalComboOf({ key: 's', control: true, alt: true, shift: true, meta: true })).toBe('Ctrl+Alt+Shift+Win+S')
  })

  it('功能键与特殊主键归一', () => {
    expect(canonicalComboOf({ key: 'F11' })).toBe('F11')
    expect(canonicalComboOf({ key: 'f2' })).toBe('F2')
    expect(canonicalKeyOf('-')).toBe('-')
    expect(canonicalKeyOf('Escape')).toBe('Escape')
    expect(canonicalKeyOf('esc')).toBe('Escape')
    // A lone modifier press is not a combo
    expect(canonicalComboOf({ key: 'Control', control: true })).toBeNull()
  })

  it('载荷带上全部修饰键，key 用规范名', () => {
    expect(guestKeyPayloadOf({ key: 'k', control: true, shift: true }, 'keydown')).toEqual({
      type: 'keydown',
      key: 'K',
      ctrl: true,
      alt: false,
      shift: true,
      meta: false,
    })
  })

  it('宿主推下来的清单：坏值丢掉、去重、有条数上限', () => {
    expect(normalizeForwardList(['Ctrl+S', ' Ctrl+S ', '', 3, null, 'F1'])).toEqual(['Ctrl+S', 'F1'])
    expect(normalizeForwardList('Ctrl+S')).toEqual([])
    expect(normalizeForwardList(new Array(200).fill(0).map((_, i) => 'Ctrl+' + i))).toHaveLength(64)
  })
})

describe('转发集跟着绑定走（forwardableCombos）', () => {
  beforeEach(() => {
    localStorage.clear()
    __resetRuntime()
    resetAllShortcuts()
  })

  afterEach(() => {
    __resetRuntime()
  })

  it('登记了才算：没登记的组合不转发（免得白拦网页的按键）', () => {
    expect(forwardableCombos()).not.toContain('Ctrl+S')
    const off = subscribeShortcut('learn.save', { down: () => {} })
    try {
      expect(forwardableCombos()).toContain('Ctrl+S')
    } finally {
      off()
    }
    expect(forwardableCombos()).not.toContain('Ctrl+S')
  })

  it('改键之后转发的是新组合', () => {
    const off = subscribeShortcut('learn.save', { down: () => {} })
    try {
      expect(setShortcut('learn.save', 'Ctrl+Shift+S').ok).toBe(true)
      expect(forwardableCombos()).toContain('Ctrl+Shift+S')
      expect(forwardableCombos()).not.toContain('Ctrl+S')
    } finally {
      off()
    }
  })

  it('裸功能键（F1 截图）也在转发集里', () => {
    const off = subscribeShortcut('tools.screenshot', { down: () => {} })
    try {
      expect(forwardableCombos()).toContain('F1')
    } finally {
      off()
    }
  })
})

describe('guestKeyBridge：回来的按键直接调快捷键模块（不合成 DOM 事件）', () => {
  const original = (window as unknown as { unyraNative?: unknown }).unyraNative
  let handler: ((p: unknown) => void) | null = null
  let modHandler: ((kind: 'Shift' | 'Control') => void) | null = null
  let resetHandler: (() => void) | null = null
  const pushed: string[][] = []

  beforeEach(() => {
    pushed.length = 0
    handler = null
    modHandler = null
    resetHandler = null
    localStorage.clear()
    __resetRuntime()
    resetAllShortcuts()
    ;(window as unknown as { unyraNative?: unknown }).unyraNative = {
      browser: {
        setForwardKeys: (list: string[]) => pushed.push(list),
        onGuestKey: (cb: (p: unknown) => void) => {
          handler = cb
          return () => {
            handler = null
          }
        },
        onGuestDoubleMod: (cb: (kind: 'Shift' | 'Control') => void) => {
          modHandler = cb
          return () => {
            modHandler = null
          }
        },
        onGuestResetKeys: (cb: () => void) => {
          resetHandler = cb
          return () => {
            resetHandler = null
          }
        },
      },
    }
  })

  afterEach(() => {
    ;(window as unknown as { unyraNative?: unknown }).unyraNative = original
    __resetRuntime()
  })

  it('上行推转发集，下行把组合直投给登记过的回调（down / up 成对）', () => {
    let downs = 0
    let ups = 0
    const offSave = subscribeShortcut('learn.save', {
      down: () => {
        downs++
      },
      up: () => {
        ups++
      },
    })
    const off = attachGuestKeyBridge()
    try {
      expect(pushed.length).toBeGreaterThan(0)
      expect(pushed[pushed.length - 1]).toContain('Ctrl+S')

      // Watch the document too: this direct-dispatch version **must not** synthesize any DOM keyboard event
      // (a synthetic event would bet on whether the bubble path reaches window's capture listener; losing that bet means silent no-response)
      const seen: KeyboardEvent[] = []
      const listener = (e: Event) => seen.push(e as KeyboardEvent)
      document.addEventListener('keydown', listener)
      handler?.({ type: 'keydown', key: 'S', ctrl: true, alt: false, shift: false, meta: false })
      document.removeEventListener('keydown', listener)

      expect(downs).toBe(1)
      expect(seen).toHaveLength(0)

      // No repeat while held: the same combo arriving again does not trigger down again
      handler?.({ type: 'keydown', key: 'S', ctrl: true, alt: false, shift: false, meta: false })
      expect(downs).toBe(1)

      handler?.({ type: 'keyup', key: 'S', ctrl: true, alt: false, shift: false, meta: false })
      expect(ups).toBe(1)
    } finally {
      off()
      offSave()
    }
  })

  it('没登记的组合不会误触发任何功能', () => {
    let fires = 0
    const offSave = subscribeShortcut('learn.save', {
      down: () => {
        fires++
      },
    })
    const off = attachGuestKeyBridge()
    try {
      handler?.({ type: 'keydown', key: 'K', ctrl: true, alt: false, shift: true, meta: false })
      expect(fires).toBe(0)
    } finally {
      off()
      offSave()
    }
  })

  it('拆线后不再推、也不再派发', () => {
    const off = attachGuestKeyBridge()
    const before = pushed.length
    off()
    expect(pushed.length).toBe(before)
    expect(handler).toBeNull()
    expect(modHandler).toBeNull()
    expect(resetHandler).toBeNull()
  })

  it('网页页签走了：按住中的组合被收尾，之后能再按一次（不会永远卡住）', () => {
    let downs = 0
    let ups = 0
    const offSave = subscribeShortcut('learn.save', {
      down: () => {
        downs++
      },
      up: () => {
        ups++
      },
    })
    const off = attachGuestKeyBridge()
    try {
      handler?.({ type: 'keydown', key: 'S', ctrl: true, alt: false, shift: false, meta: false })
      expect(downs).toBe(1)
      // keyup never comes (tab closed / page navigated away): this reset closes out the "held" state
      resetHandler?.()
      expect(ups).toBe(1)
      handler?.({ type: 'keydown', key: 'S', ctrl: true, alt: false, shift: false, meta: false })
      expect(downs).toBe(2)
    } finally {
      off()
      offSave()
    }
  })

  it('双击裸修饰键：报上来之后经总线交给消费方（不是快捷键）', () => {    let shifts = 0
    let ctrls = 0
    const offShift = subscribeDoubleMod('Shift', () => {
      shifts++
    })
    const offCtrl = subscribeDoubleMod('Control', () => {
      ctrls++
    })
    const off = attachGuestKeyBridge()
    try {
      modHandler?.('Shift')
      modHandler?.('Control')
      expect(shifts).toBe(1)
      expect(ctrls).toBe(1)
    } finally {
      off()
      offShift()
      offCtrl()
    }
  })
})

describe('doubleMod 总线', () => {
  it('只通知同类订阅者，退订后不再通知', () => {
    let shifts = 0
    let ctrls = 0
    const offShift = subscribeDoubleMod('Shift', () => {
      shifts++
    })
    const offCtrl = subscribeDoubleMod('Control', () => {
      ctrls++
    })
    fireDoubleMod('Shift')
    expect(shifts).toBe(1)
    expect(ctrls).toBe(0)
    offShift()
    fireDoubleMod('Shift')
    expect(shifts).toBe(1)
    offCtrl()
  })
})
