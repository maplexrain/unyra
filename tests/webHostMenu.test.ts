/** @vitest-environment happy-dom */
/**
 * Host-menu mode of the guest selection watcher: the guest measures the selection and relays it;
 * the host React browse layer draws the one shared selection menu.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildSelectionWatcherScript } from '../shared/webSelectionMenu'

const TEXT = '先读第一句。这里有一句要记的话。中间隔点别的。这里有一句要记的话。收尾。'
const labels = { understand: '了解', note: '注解', mark: '标记' }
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
  const w = window as unknown as Record<string, unknown>
  delete w.__unyraReportBrowseSelection
  delete w.__unyraReportBrowseDismiss
  delete w.__unyraMarkAtPoint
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

const wait = () => new Promise((r) => setTimeout(r, 10))

function runHostWatcher(picked: string[] = [], reports: Array<unknown> = [], dismissed: boolean[] = []) {
  const w = window as unknown as Record<string, unknown>
  w.__unyraMenuPick = (a: string) => picked.push(a)
  w.__unyraReportBrowseSelection = (p: unknown) => reports.push(p)
  w.__unyraReportBrowseDismiss = () => dismissed.push(true)
  delete w.__unyraSelWatcher
  delete w.__unyraPickSel
  new Function(buildSelectionWatcherScript(labels, { dark: false, hostMenu: true }))()
  return { picked, reports, dismissed }
}

describe('浏览层宿主菜单：guest 只上报选区（hostMenu）', () => {
  it('选中文本只上报快照，不在 guest 里画菜单', async () => {
    const { reports } = runHostWatcher()
    select('先读第一句', 0)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await wait()
    expect(document.getElementById('unyra-sel-menu')).toBeNull()
    const last = reports.at(-1) as { text: string; occurrence: number; start: number; end: number; rect: Record<string, number> }
    expect(last.text).toBe('先读第一句')
    expect(last.occurrence).toBe(0)
    expect(last.start).toBe(0)
    expect(last.end).toBe(5)
    expect(last.rect).toMatchObject({ left: 10, top: 20, width: 120, height: 16 })
  })

  it('数字键只在宿主菜单激活时转发；直接走 __unyraPickSel + __unyraMenuPick', async () => {
    const { picked, reports } = runHostWatcher()
    select('这里有一句要记的话。', 1)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await wait()
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: '3' }))
    expect(picked).toEqual([])
    ;(window as unknown as { __unyraSetBrowseMenuActive: (on: boolean) => void }).__unyraSetBrowseMenuActive(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: '3' }))
    expect(picked).toEqual(['selection:mark'])
    const cache = (window as unknown as { __unyraPickSel: { term: string; occurrence: number; start: number; end: number } }).__unyraPickSel
    expect(cache.term).toBe('这里有一句要记的话。')
    expect(cache.occurrence).toBe(1)
    // 转发动作时不清空选区（等宿主收起菜单时再统一清理）
    expect(reports.at(-1)).not.toBeNull()
  })

  it('Esc 关闭并上报 null；宿主关闭菜单也会上报 null', async () => {
    const { reports } = runHostWatcher()
    select('先读第一句', 0)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await wait()
    ;(window as unknown as { __unyraSetBrowseMenuActive: (on: boolean) => void }).__unyraSetBrowseMenuActive(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))
    expect(reports.at(-1)).toBeNull()
    ;(window as unknown as { __unyraSetBrowseMenuActive: (on: boolean) => void }).__unyraSetBrowseMenuActive(false)
    expect(reports.at(-1)).toBeNull()
  })

  it('mousedown 收起并上报 null', async () => {
    const { reports } = runHostWatcher()
    select('先读第一句', 0)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await wait()
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    expect(reports.at(-1)).toBeNull()
  })

  it('点击空白处通知宿主关闭 tip，点击已有标记本身不触发', async () => {
    const { reports, dismissed } = runHostWatcher()
    select('先读第一句', 0)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await wait()
    reports.length = 0
    dismissed.length = 0
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    const blankDismisses = dismissed.length
    expect(blankDismisses).toBeGreaterThan(0)

    dismissed.length = 0
    const mark = document.createElement('span')
    mark.setAttribute('data-unyra-mark', 'm1')
    mark.textContent = '标记文字'
    document.body.appendChild(mark)
    mark.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    expect(dismissed).toHaveLength(0)

    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    expect(dismissed.length).toBe(blankDismisses)
  })

  it('CSS Highlight 标记没有 span：坐标命中标记时不触发空白关闭', () => {
    const { dismissed } = runHostWatcher()
    ;(window as unknown as Record<string, unknown>).__unyraMarkAtPoint = (x: number, y: number) => x === 100 && y === 100
    dismissed.length = 0
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 100, clientY: 100 }))
    expect(dismissed).toHaveLength(0)
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }))
    expect(dismissed.length).toBeGreaterThan(0)
  })
})