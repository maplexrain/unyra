// @vitest-environment happy-dom
/**
 * The node focus reticle is the only entry to dimming: every card has one, and clicking it
 * calls back only that card's uuid; focusIds are decided solely by the focus closure passed
 * in from the host, and cards no longer dim themselves by hover / selected.
 */
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { CanvasCards } from '../src/components/learn/structure/CanvasCards'
import type { CardView } from '../src/components/learn/structure/structureView'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const note = (uuid: string, x: number): CardView =>
  ({ uuid, kind: 'file', title: uuid, subtitle: 'a.md', x, y: 0, file: { fileKind: 'local', url: 'a.md' } }) as CardView

const fileCard = (uuid: string, title: string, url: string): CardView =>
  ({ uuid, kind: 'file', title, subtitle: url, x: 0, y: 0, file: { fileKind: 'local', url } }) as CardView

function renderCards(
  focusRootId: string | null,
  focusIds: Set<string> | null,
  selectedId: string | null = null,
  cards: CardView[] = [note('a', 0), note('b', 300)],
) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const focused: string[] = []
  const fileNodes = Object.fromEntries(
    cards
      .filter((c) => c.kind === 'file' && c.file)
      .map((c) => [
        c.uuid,
        {
          id: c.uuid,
          goalId: 'goal',
          kind: 'file',
          title: c.title,
          data: { fileKind: c.file?.fileKind, url: c.file?.url },
        },
      ]),
  )
  const store = { nodes: fileNodes }
  act(() => {
    root.render(
      <CanvasCards
        {...({
          displayCards: cards,
          selectedId,
          focusRootId,
          onFocusNode: (uuid: string) => focused.push(uuid),
          multiIds: null,
          focusIds,
          height: () => 120,
          draft: null,
          flashId: null,
          candidateIds: null,
          tourOpen: false,
          viewportBox: null,
          upstreamEdgeSet: new Set<string>(),
          leafOwnerCache: new Map(),
          byId: new Map(cards.map((card) => [card.uuid, card])),
          edges: [],
          store,
          goalId: 'goal',
          docs: {},
          exams: {},
          editingSlot: null,
          setEditingSlot: () => {},
          cancelledEditRef: { current: false },
          commitEditingSlot: () => {},
          addingSlotUuid: null,
          setAddingSlotUuid: () => {},
          addingSlotText: '',
          setAddingSlotText: () => {},
          cancelledAddRef: { current: false },
          commitAddingSlot: () => {},
          setHoverSlot: () => {},
          setMenu: () => {},
          setMenuText: () => {},
          projExpanded: {},
          projTrees: {},
          projTreeRows: () => [],
          toggleProjRoot: () => {},
          toggleProjDir: () => {},
        } as any)}
      />,
    )
  })
  return { host, root, focused }
}

describe('CanvasCards 准星聚焦', () => {
  it('每张卡都渲染准星，点击回调自己的 uuid', () => {
    const { host, root, focused } = renderCards(null, null)
    expect(host.querySelectorAll('[data-node-focus]').length).toBe(2)
    const first = host.querySelector<HTMLButtonElement>('[data-node-id="a"] [data-node-focus]')
    act(() => first?.click())
    expect(focused).toEqual(['a'])
    act(() => root.unmount())
    host.remove()
  })

  it('只有 focusIds 之外的卡变暗；卡本身的 hover / 选中不再触发', () => {
    const { host, root } = renderCards('a', new Set(['a']))
    expect(host.querySelector('[data-node-id="a"]')?.className).not.toContain('is-dimmed')
    expect(host.querySelector('[data-node-id="b"]')?.className).toContain('is-dimmed')
    act(() => root.unmount())
    host.remove()
  })

  it('没有准星闭包时，hover / 选中不会让别的卡变暗', () => {
    const { host, root } = renderCards(null, null, 'a')
    expect(host.querySelectorAll('.is-dimmed')).toHaveLength(0)
    act(() => root.unmount())
    host.remove()
  })
})

describe('CanvasCards 认领旗子', () => {
  it('认领中的节点插上一面带 Agent 头像的旗子，不挤压 NEW 徽章', () => {
    const claimed = {
      ...note('claimed', 0),
      isNew: true,
      claim: { agentId: 'designer', agentName: '设计师', avatarId: 'turtle-designer', at: 1 },
    }
    const { host, root } = renderCards(null, null, null, [claimed])
    const flag = host.querySelector('[data-node-id="claimed"] .topo-claim-flag')
    expect(flag?.getAttribute('data-claim-agent')).toBe('designer')
    expect(flag?.getAttribute('title')).toContain('设计师')
    expect(flag?.querySelector('canvas.topo-claim-flag-canvas')).toBeTruthy()
    expect(host.querySelector('.topo-claim-marker')).toBeNull()
    // 旗杆在左上、NEW 在右上，互不挤压
    expect(host.querySelector<HTMLElement>('.topo-new-badge')?.style.right).toBe('')
    act(() => root.unmount())
    host.remove()
  })

  it('没有认领的节点不插旗', () => {
    const { host, root } = renderCards(null, null, null, [note('plain', 0)])
    expect(host.querySelector('.topo-claim-flag')).toBeNull()
    act(() => root.unmount())
    host.remove()
  })
})

describe('CanvasCards 类型派生底色', () => {
  it('同后缀文件同色，不同后缀不同色；卡片根写入 --tone 供徽章继承', () => {
    const cards = [
      fileCard('pdf1', '讲义.pdf', '@files/讲义.pdf'),
      fileCard('pdf2', '习题.pdf', '@files/习题.pdf'),
      fileCard('tex', '源文件.tex', '@files/源文件.tex'),
      note('n', 900),
    ]
    const { host, root } = renderCards(null, null, null, cards)
    const toneOf = (uuid: string) =>
      (host.querySelector<HTMLElement>(`[data-node-id="${uuid}"]`)?.style.getPropertyValue('--tone') ?? '')
    expect(toneOf('pdf1')).toContain('color-mix')
    expect(toneOf('pdf1')).toBe(toneOf('pdf2'))
    expect(toneOf('pdf1')).not.toBe(toneOf('tex'))
    expect(toneOf('pdf1')).not.toBe(toneOf('n'))
    // The badge no longer carries a fixed type-color class and shows the file suffix directly, so it can inherit the derived color from the card root
    const pdfBadge = host.querySelector('[data-node-id="pdf1"] .topo-badge')
    expect(pdfBadge?.className).not.toContain('topo-tone-')
    expect(pdfBadge?.textContent).toContain('PDF')
    expect(host.querySelector('[data-node-id="tex"] .topo-badge')?.textContent).toContain('TEX')
    act(() => root.unmount())
    host.remove()
  })
})
