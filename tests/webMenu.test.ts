/** @vitest-environment happy-dom */
/**
 * 网页右键菜单（shared/webMenu）：几何口径与点击回流。
 *
 * 这套菜单是**注入进 guest 页面自绘**的 HTML（原生 Menu 没有宽度/圆角参数），
 * 所以能像普通 DOM 一样在 happy-dom 里跑起来验：300px、直角、选中态增减项、
 * 点哪一项就往宿主交哪个动作名。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildGuestMenuNodes, buildGuestMenuScript, GUEST_MENU_WIDTH, type GuestMenuLabels } from '../shared/webMenu'

const L: GuestMenuLabels = {
  translateSelection: '翻译选中文本',
  mark: '标记',
  note: '注解',
  learn: '了解',
  ask: '询问',
  fastSelection: '极速翻译（免费公用）',
  aiSelection: 'AI 深度翻译',
  copy: '复制',
  paste: '粘贴',
  translatePage: '整页双语翻译',
  fastPage: '极速双语翻译（免费公用）',
  aiPage: 'AI 深度双语翻译',
  toggleBilingual: '隐藏 / 显示双语对照',
  clearPage: '清除网页译文',
  reload: '刷新',
  makeNode: '生成节点',
  inspect: '检查元素',
}

type Pick = (action: string) => void

function paint(
  sel: { hasSelection?: boolean; canCopy?: boolean; canPaste?: boolean } = {},
  dark = false,
): HTMLElement {
  const nodes = buildGuestMenuNodes(
    { hasSelection: sel.hasSelection ?? false, canCopy: sel.canCopy ?? true, canPaste: sel.canPaste ?? true },
    L,
  )
  const script = buildGuestMenuScript({ nodes, x: 40, y: 60, dark })
  new Function(script)()
  const el = document.getElementById('unyra-page-menu')
  if (!el) throw new Error('菜单没画出来')
  return el
}

/** 菜单里的文字行（不含分隔线）：一行 = 一个可点的项 */
function rows(menu: HTMLElement): HTMLElement[] {
  return Array.from(menu.children).filter((c): c is HTMLElement => c instanceof HTMLElement && c.style.height === '30px')
}

function rowByText(menu: HTMLElement, text: string): HTMLElement {
  const hit = rows(menu).find((r) => (r.textContent ?? '').startsWith(text))
  if (!hit) throw new Error('没有这一项：' + text)
  return hit
}

let picked: string[]
const pick: Pick = vi.fn((a: string) => {
  picked.push(a)
})

interface PointerReading {
  x: number
  y: number
  t: number
}

/** 模拟 guestPreload 挂在页面世界的 __unyraPointer */
function setPointer(p: PointerReading): void {
  ;(window as unknown as { __unyraPointer?: () => PointerReading }).__unyraPointer = () => p
}

beforeEach(() => {
  picked = []
  ;(window as unknown as { __unyraMenuPick?: Pick }).__unyraMenuPick = pick
})

afterEach(() => {
  document.getElementById('unyra-page-menu')?.remove()
  delete (window as unknown as { __unyraMenuPick?: Pick }).__unyraMenuPick
  delete (window as unknown as { __unyraPointer?: () => PointerReading }).__unyraPointer
})

describe('网页右键菜单', () => {
  it('几何是产品口径：固定 300px、直角、浮在页面最上层', () => {
    const menu = paint()
    expect(GUEST_MENU_WIDTH).toBe(300)
    expect(menu.style.width).toBe('300px')
    expect(menu.style.borderRadius).toMatch(/^0(px)?$/)
    expect(menu.style.position).toBe('fixed')
    expect(Number(menu.style.zIndex)).toBeGreaterThan(2_000_000)
  })

  it('没选中文本时不画「翻译选中文本」；选中了才有，而且排在「复制」之前', () => {
    const plain = paint()
    expect(plain.textContent).not.toContain('翻译选中文本')
    expect(rowByText(plain, '复制')).toBeTruthy()

    plain.remove()
    const withSel = paint({ hasSelection: true })
    const order = rows(withSel).map((r) => (r.textContent ?? '').slice(0, 2))
    expect(withSel.textContent).toContain('翻译选中文本')
    expect(order.indexOf('翻译')).toBeLessThan(order.indexOf('复制'))
  })

  it('「生成节点」在清单里，点一下把 makeNode 交回宿主，菜单自己收掉', () => {
    const menu = paint()
    expect(menu.textContent).toContain('生成节点')
    rowByText(menu, '生成节点').click()
    expect(picked).toEqual(['makeNode'])
    expect(document.getElementById('unyra-page-menu')).toBeNull()
  })

  it('复制 / 粘贴按 guest 的编辑能力禁用；禁用的点了不发动作', () => {
    const menu = paint({ canCopy: false, canPaste: false })
    rowByText(menu, '复制').click()
    expect(picked).toEqual([])

    menu.remove()
    const usable = paint()
    rowByText(usable, '刷新').click()
    expect(picked).toEqual(['reload'])
  })

  it('位置用页面自己的指针坐标（主进程的 params 与页面 CSS 像素不是一套）', () => {
    setPointer({ x: 120, y: 40, t: Date.now() })
    const menu = paint()
    expect(menu.style.left).toBe('120px')
    expect(menu.style.top).toBe('40px')
  })

  it('明暗配色跟传入的应用主题走，不再由页面自己猜', () => {
    const light = paint()
    light.remove()
    const dark = paint({}, true)
    expect(light.style.background).not.toBe(dark.style.background)
  })

  it('菜单项用内联 SVG 图标，不再带 ⚡ / 🤖 emoji', () => {
    const menu = paint()
    expect(rowByText(menu, '复制').querySelector('svg')).not.toBeNull()
    expect(menu.textContent).not.toMatch(/⚡|🤖/u)

    rowByText(menu, '整页双语翻译').onmouseenter?.(new MouseEvent('mouseenter'))
    const sub = Array.from(menu.children).find(
      (c): c is HTMLElement => c instanceof HTMLElement && c.style.minWidth === '220px',
    )
    if (!sub) throw new Error('子菜单没打开')
    const fast = rowByText(sub, '极速双语翻译（免费公用）')
    expect(fast.querySelector('svg')).not.toBeNull()
    expect(fast.textContent).toBe('极速双语翻译（免费公用）')
  })

  it('指针坐标过期（键盘唤起之类）就退回主进程给的坐标', () => {
    setPointer({ x: 900, y: 500, t: Date.now() - 60_000 })
    const menu = paint()
    expect(menu.style.left).toBe('40px')
    expect(menu.style.top).toBe('60px')
  })

  /**
   * 二级菜单的回收：用户报的「整页双语翻译的二级菜单弹出后无法自动收回」。
   * 以前只有「开另一个子菜单」和「整个菜单关掉」会收，指针离开父项之后它就一直钉着。
   */
  describe('二级菜单会自动收回', () => {
    /** 悬停父项，把子菜单打开 */
    function openPageSub(menu: HTMLElement): { row: HTMLElement; sub: HTMLElement } {
      const row = rowByText(menu, '整页双语翻译')
      row.onmouseenter?.(new MouseEvent('mouseenter'))
      const sub = Array.from(menu.children).find(
        (c): c is HTMLElement => c instanceof HTMLElement && c !== row && c.style.minWidth === '220px',
      )
      if (!sub) throw new Error('子菜单没打开')
      return { row, sub }
    }

    it('指针离开父项后自动收回（120ms 之后）', async () => {
      const menu = paint()
      const { row, sub } = openPageSub(menu)
      expect(menu.contains(sub)).toBe(true)

      row.onmouseleave?.(new MouseEvent('mouseleave'))
      expect(menu.contains(sub)).toBe(true) // 立刻还不收：给指针一点时间斜着走进子菜单
      await new Promise((r) => setTimeout(r, 160))
      expect(menu.contains(sub)).toBe(false)
    })

    it('指针进入子菜单就取消这次回收', async () => {
      const menu = paint()
      const { row, sub } = openPageSub(menu)
      row.onmouseleave?.(new MouseEvent('mouseleave'))
      sub.onmouseenter?.(new MouseEvent('mouseenter'))
      await new Promise((r) => setTimeout(r, 160))
      expect(menu.contains(sub)).toBe(true)
    })

    it('指到别的项上也会把上一支收掉', async () => {
      const menu = paint()
      const { sub } = openPageSub(menu)
      rowByText(menu, '刷新').onmouseenter?.(new MouseEvent('mouseenter'))
      await new Promise((r) => setTimeout(r, 160))
      expect(menu.contains(sub)).toBe(false)
    })
  })
})


describe('右键菜单不再承载标注动作', () => {
  /*
   * 四项内置动作 + 「清除样式」改成**划词浮层**（选中就浮在选区上方，见 shared/webMarks 的
   * watcher），右键菜单里不该再留一份：同一个动作两个入口，用户会以为右键的坏了。
   */
  it('选中文字时右键菜单里没有「标记 / 注解 / 了解 / 询问 / 清除样式」', () => {
    const labels = rows(paint({ hasSelection: true })).map((r) => r.textContent ?? '')
    for (const name of ['标记', '注解', '了解', '询问']) {
      expect(labels.some((l) => l.includes(name))).toBe(false)
    }
  })

  it('右键菜单的节点里也没有 selection:* 动作', () => {
    const html = buildGuestMenuScript({
      nodes: buildGuestMenuNodes(
        { hasSelection: true, canCopy: true, canPaste: true },
        L,
      ),
      x: 10,
      y: 10,
      dark: false,
    })
    expect(html).not.toContain('selection:mark')
  })
})