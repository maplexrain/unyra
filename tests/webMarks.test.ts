/** @vitest-environment happy-dom */
/**
 * 网页页内标注（shared/webMarks）——与文档页同一套口径的网页版实现。
 *
 * 验的是三件事：选区怎么变成「词条 + 第几次出现」、Annotation 怎么画到网页上、
 * 以及「标记」在数据上就只是 `kind:'note'` 且 `body` 为空（文档页 NodeNote 的 runAction 同一条规则）。
 *
 * 这两段脚本是注入 guest 页面执行的字符串，所以这里真在 happy-dom 里跑一遍；
 * happy-dom 的 Range 拿不到真实布局，rect 全是 0——直接替换 getClientRects，
 * 让「画」这一步有非零矩形可画。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildPaintScript,
  buildRevealScript,
  buildSelectionScript,
  buildSelectionWatcherScript,
  sanitizeWebAnnots,
  WEB_ANNOT_ACTIONS,
  type WebAnnotSpec,
} from '../shared/webMarks'

const TEXT = '先读第一句。这里有一句要记的话。中间隔点别的。这里有一句要记的话。收尾。'

let restore: Array<() => void> = []

beforeEach(() => {
  document.body.innerHTML = `<main><p id="p">${TEXT}</p></main>`
  const rect = { left: 10, top: 20, width: 120, height: 16, right: 130, bottom: 36, x: 10, y: 20, toJSON() {} } as DOMRect
  const proto = Range.prototype as unknown as Record<string, unknown>
  const oldRects = proto.getClientRects
  const oldBox = proto.getBoundingClientRect
  proto.getClientRects = () => [rect] as unknown as DOMRectList
  proto.getBoundingClientRect = () => rect
  restore = [
    () => { proto.getClientRects = oldRects },
    () => { proto.getBoundingClientRect = oldBox },
  ]
})

afterEach(() => {
  for (const fn of restore) fn()
  document.body.innerHTML = ''
})

function select(needle: string, nth: number) {
  const node = document.getElementById('p')!.firstChild!
  let i = -1
  for (let k = 0; k <= nth; k++) i = node.nodeValue!.indexOf(needle, i + 1)
  const r = document.createRange()
  r.setStart(node, i)
  r.setEnd(node, i + needle.length)
  const sel = window.getSelection()!
  sel.removeAllRanges()
  sel.addRange(r)
}

function selectionOf(needle: string, nth: number) {
  select(needle, nth)
  return new Function(`return ${buildSelectionScript()}`)() as {
    text: string
    term: string
    occurrence: number
    rect: { top: number }
  } | null
}

/** 与文档页同一条规则：body 为空就是标记 */
const mark = (term: string, occurrence = 0): WebAnnotSpec => ({ term, body: '', kind: 'note', occurrence })

function paint(annots: WebAnnotSpec[]) {
  new Function(buildPaintScript(annots, { dark: false }))()
  return document.getElementById('p')
}

/** 画出来的标注包在哪：`span[data-unyra-mark]`（直接改 DOM，不再是覆盖层色块） */
const marks = (kind?: string): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>(kind ? `span[data-unyra-mark="${kind}"]` : 'span[data-unyra-mark]'))

describe('选区 → 词条 + 出现序号', () => {
  it('划的是第几处就记第几处', () => {
    const s = selectionOf('这里有一句要记的话。', 1)
    expect(s).not.toBeNull()
    expect(s!.term).toBe('这里有一句要记的话。')
    expect(s!.occurrence).toBe(1)
  })

  it('没有选区时给 null', () => {
    window.getSelection()!.removeAllRanges()
    expect(new Function(`return ${buildSelectionScript()}`)()).toBeNull()
  })
})

describe('画标注：直接包进网页 DOM', () => {
  it('标记在命中文字的文本节点上包一层 span，颜色写在这层 span 上', () => {
    paint([mark('这里有一句要记的话。', 1)])
    const got = marks('mark')
    expect(got.length).toBeGreaterThan(0)
    expect(got[0].textContent).toBe('这里有一句要记的话。')
    expect(got[0].style.background).toContain('rgba')
    // 不再是「一层 fixed 色块」那种贴上去的画法
    expect(document.getElementById('unyra-marks-layer')).toBeNull()
  })

  it('同一页出现两次相同文字：两条 web anchor 各标各的位置', () => {
    const term = '这里有一句要记的话。'
    const first = TEXT.indexOf(term)
    const second = TEXT.indexOf(term, first + 1)
    const spec = (id: string, start: number): WebAnnotSpec => ({
      id,
      term,
      body: '',
      kind: 'note',
      anchor: { type: 'web', start, end: start + term.length, quote: term },
    })
    paint([spec('a1', first), spec('a2', second)])
    const got = marks('mark')
    expect(got).toHaveLength(2)
    expect(got.map((el) => el.textContent)).toEqual([term, term])
  })

  it('跨元素的长词条按文本节点拆成多段，各段都带上同一个词条名', () => {
    document.getElementById('p')!.innerHTML = '这里 <em>有一句</em> 要记的话。'
    paint([mark('这里 有一句 要记的话。')])
    const got = marks('mark')
    expect(got.length).toBeGreaterThan(1)
    expect(got.every((el) => el.dataset.unyraTerm === '这里 有一句 要记的话。')).toBe(true)
    expect(got.map((el) => el.textContent).join('')).toContain('有一句')
  })

  it('注解不占网页的指针事件（悬停才出卡片，不吃点击）', () => {
    paint([{ term: '这里有一句要记的话。', body: '这条要复习', kind: 'note', occurrence: 0 }])
    const got = marks('note')
    expect(got[0].style.pointerEvents).toBe('')
    expect(got[0].dataset.unyraBody).toBe('这条要复习')
  })

  it('「了解」要显眼：淡底 + 加粗虚线（用户反馈只有一条细下划线看不见）', () => {
    paint([{ term: '这里有一句要记的话。', body: '一句话释义', kind: 'understand' }])
    const box = marks('understand')[0]
    expect(box.style.borderBottom).toContain('dashed')
    expect(box.style.borderBottom).toContain('2px')
    // 有淡底色，但比「标记」的实底淡（0.18 对 0.30）
    expect(box.style.background).toContain('0.18')
  })

  it('重复调用幂等：不会叠层，也不会留下空 span', () => {
    paint([mark('这里有一句要记的话。')])
    paint([mark('这里有一句要记的话。')])
    expect(marks('mark')).toHaveLength(1)
    expect(document.querySelectorAll('span[data-unyra-mark] span[data-unyra-mark]')).toHaveLength(0)
    // 文本一个字都没少
    expect(document.getElementById('p')!.textContent).toBe(TEXT)
  })

  it('改成空列表＝把之前包的全拆掉，恢复成纯文字', () => {
    paint([mark('这里有一句要记的话。')])
    expect(marks().length).toBeGreaterThan(0)
    paint([])
    expect(marks()).toHaveLength(0)
    expect(document.getElementById('p')!.textContent).toBe(TEXT)
  })

  it('页面上找不到这段字就不画，也不报错', () => {
    paint([mark('页面里没有的话')])
    expect(marks()).toHaveLength(0)
  })

  it('occurrence 越界时退回最后一次出现（不丢标注）', () => {
    paint([mark('这里有一句要记的话。', 9)])
    expect(marks('mark').length).toBeGreaterThan(0)
  })
})

describe('跳回锚点', () => {
  it('找得到就闪一下', () => {
    expect(new Function(`return ${buildRevealScript(mark('这里有一句要记的话。', 1))}`)()).toBe(true)
    expect(document.querySelectorAll('div[style*="255,208,64"]').length).toBeGreaterThan(0)
  })
})

describe('数据整理（与文档页同口径）', () => {
  it('三个动作名与文档页划词菜单一致', () => {
    expect(WEB_ANNOT_ACTIONS).toEqual(['understand', 'note', 'mark'])
  })

  it('丢掉空词条、无内容的「了解」，kind 缺省按 understand', () => {
    const got = sanitizeWebAnnots([
      { term: '  ', body: 'x', kind: 'note' },
      { term: '词', body: '', kind: 'understand' },
      { term: '词', body: '释义' },
      { term: '标记', body: '', kind: 'note', occurrence: 2 },
      'garbage',
    ])
    expect(got).toEqual([
      { term: '词', body: '释义', kind: 'understand' },
      { term: '标记', body: '', kind: 'note', occurrence: 2 },
    ])
  })

  it('保留 id 与 web 区间锚点；不合法的 anchor 丢掉但保留旧 occurrence', () => {
    const got = sanitizeWebAnnots([
      {
        id: 'a1',
        term: '词',
        body: '',
        kind: 'note',
        occurrence: 2,
        anchor: { type: 'web', start: 5, end: 6, quote: '词', prefix: '前', suffix: '后' },
      },
      {
        id: 'a2',
        term: '词',
        body: '释义',
        kind: 'understand',
        anchor: { type: 'web', start: 9, end: 3, quote: '词' },
      },
    ])
    expect(got?.[0]).toEqual({
      id: 'a1',
      term: '词',
      body: '',
      kind: 'note',
      occurrence: 2,
      anchor: { type: 'web', start: 5, end: 6, quote: '词', prefix: '前', suffix: '后' },
    })
    expect(got?.[1]?.anchor).toBeUndefined()
  })

  it('不是数组 / 全都不合法时给 undefined（沿用旧数据）', () => {
    expect(sanitizeWebAnnots(null)).toBeUndefined()
    expect(sanitizeWebAnnots([{ term: '' }])).toBeUndefined()
  })
})

describe('悬停出卡片（不用点）', () => {
  const enter = (el: Element) => el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }))
  const leave = (el: Element) => el.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }))

  it('鼠标经过注解就浮出内容，移开后收起', () => {
    vi.useFakeTimers()
    paint([{ term: '这里有一句要记的话。', body: '这条要复习', kind: 'note', occurrence: 0 }])
    const hud = document.querySelector('[data-unyra-card="hover"]') as HTMLElement
    expect(hud.style.opacity).toBe('0')

    enter(marks('note')[0])
    expect(hud.style.opacity).toBe('1')
    expect(hud.textContent).toContain('这条要复习')
    // 标题行已经去掉：卡片里只剩正文，不再先来一行「注解」
    expect(hud.textContent).toBe('这条要复习')
    // 与文档页同一套提示：气泡带指向标记的小三角，贴在文字上方（顶部放不下才翻下去）
    expect(hud.querySelector('[aria-hidden="true"]')).not.toBeNull()
    expect(['top', 'bottom']).toContain(hud.getAttribute('data-side'))

    leave(marks('note')[0])
    expect(hud.style.opacity).toBe('1') // 有 320ms 宽限，不闪断
    vi.advanceTimersByTime(200)
    expect(hud.style.opacity).toBe('1')
    vi.advanceTimersByTime(200)
    expect(hud.style.opacity).toBe('0')
    vi.useRealTimers()
  })

  it('鼠标移到卡片上时不收起，离开卡片后按宽限收起', () => {
    vi.useFakeTimers()
    paint([{ term: '这里有一句要记的话。', body: '这条要复习', kind: 'note', occurrence: 0 }])
    const hud = document.querySelector('[data-unyra-card="hover"]') as HTMLElement
    enter(marks('note')[0])
    leave(marks('note')[0])
    enter(hud)
    vi.advanceTimersByTime(500)
    expect(hud.style.opacity).toBe('1')
    leave(hud)
    vi.advanceTimersByTime(400)
    expect(hud.style.opacity).toBe('0')
    vi.useRealTimers()
  })

  it('注解卡片提供「修改」，点击回传 builtin / term#occurrence / edit', () => {
    const action = vi.fn()
    ;(window as unknown as { __unyraMarkAction: typeof action }).__unyraMarkAction = action
    paint([{
      term: '这里有一句要记的话。',
      body: '这条要复习',
      kind: 'note',
      occurrence: 0,
      id: '这里有一句要记的话。#0',
      card: { actions: [{ id: 'edit', label: '修改' }] },
    }])
    const hud = document.querySelector('[data-unyra-card="hover"]') as HTMLElement
    enter(marks('note')[0])
    const btn = hud.querySelector('button')!
    // 文字按钮已换成 SVG 图标：没有文字，动作名只留在无障碍属性里
    expect(btn.textContent?.trim()).toBe('')
    expect(btn.querySelector('svg')).not.toBeNull()
    expect(btn.getAttribute('aria-label')).toBe('修改')
    btn.click()
    expect(action).toHaveBeenCalledWith('builtin', '这里有一句要记的话。#0', 'edit')
  })

  it('「了解」卡片提供追问按钮，图标后备注追问条数，点击回传 followup', () => {
    const action = vi.fn()
    ;(window as unknown as { __unyraMarkAction: typeof action }).__unyraMarkAction = action
    paint([{
      term: '这里有一句要记的话。',
      body: '一句话释义',
      kind: 'understand',
      occurrence: 0,
      id: '这里有一句要记的话。#0',
      card: { actions: [{ id: 'followup', label: '追问', text: '2 条追问' }] },
    }])
    const hud = document.querySelector('[data-unyra-card="hover"]') as HTMLElement
    enter(marks('understand')[0])
    const btn = hud.querySelector('button')!
    expect(btn.querySelector('svg')).not.toBeNull()
    expect(btn.textContent).toContain('2 条追问')
    // 带文案时按钮宽度放开，不再固定 19px
    expect(btn.style.width).toBe('auto')
    btn.click()
    expect(action).toHaveBeenCalledWith('builtin', '这里有一句要记的话。#0', 'followup')
  })

  it('「了解」也能悬停看释义', () => {
    paint([{ term: '这里有一句要记的话。', body: '一句话释义', kind: 'understand' }])
    const hud = document.querySelector('[data-unyra-card="hover"]') as HTMLElement
    enter(marks('understand')[0])
    expect(hud.style.opacity).toBe('1')
    expect(hud.textContent).toContain('一句话释义')
  })

  it('标记没有内容，不给它挂悬停（也就不会有卡片）', () => {
    paint([mark('这里有一句要记的话。')])
    const hud = document.querySelector('[data-unyra-card="hover"]') as HTMLElement
    enter(marks('mark')[0])
    expect(hud.style.opacity).toBe('0')
  })
})

describe('划词菜单（选中就浮在选区上方）', () => {
  const labels = { understand: '了解', note: '注解', mark: '标记' }

  function runWatcher(picked: string[] = []) {
    const w = window as unknown as Record<string, unknown>
    w.__unyraMenuPick = (a: string) => picked.push(a)
    delete w.__unyraSelWatcher
    new Function(buildSelectionWatcherScript(labels, { dark: false }))()
    return picked
  }

  const menu = (): HTMLElement | null => document.getElementById('unyra-sel-menu')

  it('划完一段短词条：三项横排在同一张卡里，每项带 SVG 图标', async () => {
    runWatcher()
    // 不带句读的短词条才有「了解」（与文档页 concept 规则一致，见 itemsOf）
    select('先读第一句', 0)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await new Promise((r) => setTimeout(r, 10))
    const el = menu()
    expect(el).not.toBeNull()
    const buttons = Array.from(
      el!.querySelectorAll('[data-unyra-sel-actions] button'),
    )
    expect(buttons.map((b) => b.textContent)).toEqual(['了解', '注解', '标记'])
    expect(buttons.every((b) => b.querySelector('svg'))).toBe(true)
    // 卡片本身是竖排（预览在上、动作在下），动作行是横排
    expect(el!.style.flexDirection).toBe('column')
    expect((el!.querySelector('[data-unyra-sel-actions]') as HTMLElement).style.flexDirection).not.toBe('column')
    // 摆在选区上方（rect.top = 20）
    expect(parseFloat(el!.style.top)).toBeLessThan(20)
  })

  it('数字键 1~3 直接触发对应项（菜单开着时才拦）', async () => {
    const picked = runWatcher()
    select('先读第一句', 0)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await new Promise((r) => setTimeout(r, 10))
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: '3' }))
    expect(picked).toEqual(['selection:mark'])
    expect(menu()).toBeNull()
  })

  it('整段长文本（带句读）：也给「了解」（上限 1000 字）', async () => {
    runWatcher()
    const whole = document.createRange()
    const node = document.getElementById('p')!.firstChild!
    whole.setStart(node, 0)
    whole.setEnd(node, node.nodeValue!.length)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(whole)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await new Promise((r) => setTimeout(r, 10))
    const texts = Array.from(menu()!.querySelectorAll('[data-unyra-sel-actions] button')).map((b) => b.textContent)
    expect(texts).toContain('了解')
    expect(texts.length).toBe(3)
  })

  it('超过 1000 字的整段：不给「了解」', async () => {
    document.getElementById('p')!.textContent = '字'.repeat(1001)
    runWatcher()
    const whole = document.createRange()
    const node = document.getElementById('p')!.firstChild!
    whole.setStart(node, 0)
    whole.setEnd(node, node.nodeValue!.length)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(whole)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await new Promise((r) => setTimeout(r, 10))
    const texts = Array.from(menu()!.querySelectorAll('[data-unyra-sel-actions] button')).map((b) => b.textContent)
    expect(texts).not.toContain('了解')
    expect(texts.length).toBe(2)
  })

  it('点「标记」：选区缓存给主进程读，动作名走 __unyraMenuPick', async () => {
    const picked = runWatcher()
    select('这里有一句要记的话。', 1)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await new Promise((r) => setTimeout(r, 10))
    const btn = Array.from(menu()!.querySelectorAll('button')).find((b) => (b.textContent ?? '').startsWith('标记'))!
    btn.click()
    const cached = (window as unknown as Record<string, { term: string; occurrence: number; start: number; end: number; at: number }>).__unyraPickSel
    expect(cached.term).toBe('这里有一句要记的话。')
    expect(cached.occurrence).toBe(1)
    const first = TEXT.indexOf('这里有一句要记的话。')
    const second = TEXT.indexOf('这里有一句要记的话。', first + 1)
    expect(cached.start).toBe(second)
    expect(cached.end).toBe(second + '这里有一句要记的话。'.length)
    expect(typeof cached.at).toBe('number')
    expect(picked).toEqual(['selection:mark'])
    expect(menu()).toBeNull()
  })

  it('点「注解」：就在菜单里写，回车把正文随选区一起回传', async () => {
    const picked = runWatcher()
    select('这里有一句要记的话。', 0)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await new Promise((r) => setTimeout(r, 10))
    const noteBtn = Array.from(menu()!.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '') === '注解',
    )!
    noteBtn.click()
    const ta = menu()!.querySelector('textarea') as HTMLTextAreaElement
    expect(ta).not.toBeNull()
    ta.value = '这一段要记下来'
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    ta.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
    const cached = (window as unknown as Record<string, { body?: string; term: string }>).__unyraPickSel
    expect(cached.term).toBe('这里有一句要记的话。')
    expect(cached.body).toBe('这一段要记下来')
    expect(picked).toEqual(['selection:note'])
    expect(menu()).toBeNull()
  })

  it('Esc 收起菜单', async () => {
    runWatcher()
    select('这里有一句要记的话。', 0)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await new Promise((r) => setTimeout(r, 10))
    expect(menu()).not.toBeNull()
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))
    expect(menu()).toBeNull()
  })

  it('选区塌陷（只是点了一下）不弹菜单', async () => {
    runWatcher()
    window.getSelection()!.removeAllRanges()
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await new Promise((r) => setTimeout(r, 10))
    expect(menu()).toBeNull()
  })
})
