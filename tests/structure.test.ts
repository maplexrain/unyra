import { describe, expect, it } from 'vitest'
import {
  CARD_H,
  CARD_W,
  PROJ_CARD_W,
  ROW_GAP,
  STRUCT_MAX_ZOOM,
  STRUCT_MIN_ZOOM_FACTOR,
  STRUCT_MIN_ZOOM_FLOOR,
  boundsOf,
  cardWidthOf,
  clampZoom,
  emptyStructure,
  fitZoom,
  freeSpotNear,
  keepsStructure,
  mergeStructure,
  minZoomOf,
  normalizeStructure,
  normalizeStructureBook,
  type NodeKind,
} from '../src/learn/structure'

function card(uuid: string, kind: NodeKind, x = 0, y = 0): { uuid: string; kind: NodeKind; x: number; y: number } {
  return { uuid, kind, x, y }
}

describe('结构图（v2）：包围盒与缩放（几何口径与 v1 一致）', () => {
  it('卡片宽度：目录卡独宽，其余普通卡 240', () => {
    expect(cardWidthOf('directory')).toBe(PROJ_CARD_W)
    expect(cardWidthOf('doc')).toBe(CARD_W)
    expect(CARD_W).toBe(240)
    expect(cardWidthOf('file')).toBe(CARD_W)
    expect(cardWidthOf('exam')).toBe(CARD_W)
  })

  it('包围盒按卡片尺寸算，不是按坐标点算', () => {
    const box = boundsOf([card('a', 'doc', 100, 50), card('b', 'doc', 400, 200)])
    expect(box).toEqual({ x: 100, y: 50, width: 400 + CARD_W - 100, height: 150 + CARD_H })
  })

  it('freeSpotNear：锚点空就原样返回，被占就往下找第一块空位', () => {
    // One card occupying (400, 0)
    const nodes = [card('a', 'doc', 400, 0)]
    const size = { width: CARD_W, height: CARD_H }
    // The anchor collides exactly: move down to the first empty spot
    const spot = freeSpotNear(nodes, { x: 400, y: 0 }, size)
    expect(spot.y).toBeGreaterThanOrEqual(CARD_H)
    // The anchor is already empty: return as-is
    expect(freeSpotNear(nodes, { x: 900, y: 0 }, size)).toEqual({ x: 900, y: 0 })
    // A whole column taken: the returned spot is finite (does not diverge, coordinates finite)
    const column = Array.from({ length: 6 }, (_, i) => card(`c${i}`, 'doc', 400, i * (CARD_H + ROW_GAP)))
    const last = freeSpotNear(column, { x: 400, y: 0 }, size)
    expect(Number.isFinite(last.y)).toBe(true)
  })

  it('空图没有包围盒（调用方据此不缩放）', () => {
    expect(boundsOf([])).toBeNull()
  })

  it('缩放下限由内容包围盒算出，但不低于 40%', () => {
    const view = { width: 1000, height: 700 }
    const tight = boundsOf([card('a', 'doc', 0, 0), card('b', 'doc', 100, 0)])
    const wide = boundsOf([card('a', 'doc', 0, 0), card('b', 'doc', 5000, 0)])
    const zTight = minZoomOf(tight, view)
    const zWide = minZoomOf(wide, view)
    expect(zTight).toBeGreaterThan(zWide)
    // Lower bound = max(40%, zoom that just fits × factor): factor < 1, leaving blank draggable room around the edges
    expect(zTight).toBeCloseTo(
      Math.max(STRUCT_MIN_ZOOM_FLOOR, fitZoom(tight!, view) * STRUCT_MIN_ZOOM_FACTOR),
      6,
    )
    // When the graph is too spread out, "fit to canvas" also stops at 40%, letting the user drag to see the rest
    expect(zWide).toBe(STRUCT_MIN_ZOOM_FLOOR)
    expect(tight!.width * zTight).toBeLessThanOrEqual(view.width)
  })

  it('上限固定、下限有绝对兜底', () => {
    const view = { width: 1000, height: 700 }
    const tiny = boundsOf([card('a', 'doc', 0, 0)])
    // Even one node stops at the fixed upper bound
    expect(fitZoom(tiny!, view)).toBeLessThanOrEqual(STRUCT_MAX_ZOOM)
    // Node dragged to the edge: the lower bound does not drop to 0 (otherwise it could shrink to invisibility)
    const far = boundsOf([card('a', 'doc', 0, 0), card('b', 'doc', 1_000_000, 0)])
    expect(fitZoom(far!, view)).toBeGreaterThanOrEqual(STRUCT_MIN_ZOOM_FLOOR)
  })

  it('缩放只被收进区间，不会被自动改掉', () => {
    const view = { width: 1000, height: 700 }
    const box = boundsOf([card('a', 'doc', 0, 0), card('b', 'doc', 3000, 0)])
    const min = minZoomOf(box, view)
    // User goes below the lower bound → clamp back to it
    expect(clampZoom(min / 2, box, view)).toBeCloseTo(min, 6)
    // User goes above the upper bound → clamp back to it
    expect(clampZoom(99, box, view)).toBe(STRUCT_MAX_ZOOM)
    // Inside the range, return as-is: there is no "recompute the current value from the bounds" logic here
    const mid = (min + STRUCT_MAX_ZOOM) / 2
    expect(clampZoom(mid, box, view)).toBe(mid)
  })
})

describe('结构图（v2）：读盘校验', () => {
  it('v2 坐标表逐键重建：坏坐标丢掉、便条保留、edgeStyle 认得', () => {
    const map = normalizeStructure({
      version: 2,
      positions: {
        a: { x: 0, y: 0 },
        b: { x: 'NaN', y: 0 },
        c: { x: 5, y: 5, note: '贴一张便条' },
        d: { y: 5 },
      },
      edgeStyle: 'curved',
    })
    expect(map.positions).toEqual({
      a: { x: 0, y: 0 },
      c: { x: 5, y: 5, note: '贴一张便条' },
    })
    expect(map.edgeStyle).toBe('curved')

    const mapWithLegacyView = normalizeStructure({
      version: 2,
      positions: {},
      viewMode: 'tree',
      treeRootId: ' d1 ',
    })
    expect(mapWithLegacyView).not.toHaveProperty('viewMode')
    expect(mapWithLegacyView).not.toHaveProperty('treeRootId')

    const mapWithFlag = normalizeStructure({
      version: 2,
      positions: {},
      flag: { x: 128.5, y: -64 },
    })
    expect(mapWithFlag.flag).toEqual({ x: 128.5, y: -64 })
    expect(normalizeStructure({ version: 2, positions: {}, flag: { x: 'bad', y: 3 } }).flag).toBeUndefined()
  })

  it('v1 卡片表折成 v2 坐标表：d:/e:/entry: 映射，n:/s:/o: 放弃（交给自动铺排）', () => {
    const map = normalizeStructure({
      version: 1,
      nodes: [
        { id: 'd:doc1', kind: 'doc', x: 1, y: 2, ref: 'doc1' },
        { id: 'o:doc1', kind: 'doc', x: 3, y: 4, ref: 'doc1', note: '旧大纲便条' },
        { id: 'e:ex1', kind: 'exam', x: 5, y: 6, ref: 'ex1' },
        { id: 'entry:root', kind: 'entry', x: 7, y: 8 },
        { id: 'n:doc1:错题', kind: 'note', x: 9, y: 10, ref: 'doc1:错题' },
        { id: 's:doc1:实验', kind: 'superdoc', x: 11, y: 12, ref: 'doc1:实验' },
        { id: 'd:dup', kind: 'doc', x: 13, y: 14, ref: 'dup' },
        { id: 'd:dup', kind: 'doc', x: 15, y: 16, ref: 'dup' },
        { id: 'bad', kind: 'nope', x: 0, y: 0 },
      ],
      edges: [{ from: 'd:doc1', to: 'e:ex1' }],
      hidden: ['d:gone'],
    })
    // Strip the d:/e: prefix for doc/exam uuid; entry: stays as a new key; duplicate ids keep the first; bad types are dropped
    expect(map.positions).toEqual({
      doc1: { x: 1, y: 2 },
      ex1: { x: 5, y: 6 },
      'entry:root': { x: 7, y: 8 },
      dup: { x: 13, y: 14 },
    })
    // Edges and tombstones do not enter v2: edges are all derived; tombstones retired with "delete removes the entity"
    expect(map).not.toHaveProperty('nodes')
    expect(map).not.toHaveProperty('edges')
    expect(map).not.toHaveProperty('hidden')
  })

  it('空值与非对象输入给一张空图，不抛异常', () => {
    expect(normalizeStructure(null)).toEqual(emptyStructure())
    expect(normalizeStructure('x')).toEqual(emptyStructure())
    expect(normalizeStructure({ positions: 'oops' })).toEqual(emptyStructure())
  })

  it('整本账：目标不在的直接丢；空坐标表但带排列方式 / 红旗的仍保留', () => {
    const out = normalizeStructureBook(
      {
        g1: { version: 2, positions: { a: { x: 0, y: 0 } } },
        g2: { version: 2, positions: {} },
        g3: { version: 2, positions: { b: { x: 1, y: 1 } } },
        g4: { version: 2, positions: {}, viewMode: 'tree' },
        g5: { version: 2, positions: {}, treeRootId: 'd2' },
        g6: { version: 2, positions: {}, flag: { x: 9, y: 11 } },
        g7: { version: 2, positions: {}, layoutMode: 'dense' },
        gone: { version: 2, positions: { c: { x: 2, y: 2 } } },
      },
      new Set(['g1', 'g2', 'g4', 'g5', 'g6', 'g7']),
    )
    expect(Object.keys(out)).toEqual(['g1', 'g6', 'g7'])
    expect(out.g6?.flag).toEqual({ x: 9, y: 11 })
    expect(out.g7?.layoutMode).toBe('dense')
  })

  it('keepsStructure：只有红旗 / 排列方式的图不算空壳，只有 version 的才算', () => {
    // Place a flag in a graph with no dragged cards yet: the position table is empty, but this record must stay (otherwise the flag vanishes on release)
    expect(keepsStructure({ version: 2, positions: {}, flag: { x: 120, y: -8 } })).toBe(true)
    for (const extra of [
      { layoutMode: 'dense' as const },
      { edgeStyle: 'straight' as const },
    ]) {
      expect(keepsStructure({ version: 2, positions: {}, ...extra })).toBe(true)
    }
    expect(keepsStructure(emptyStructure())).toBe(false)
    // Same criterion as reading the disk: what stays on write-back survives the read-back
    expect(normalizeStructureBook({ g: { version: 2, positions: {}, flag: { x: 1, y: 2 } } }, new Set(['g'])).g?.flag).toEqual({
      x: 1,
      y: 2,
    })
  })

  it('mergeStructure：空账本里放旗留得住，把旗召回又回到「没有这本账」', () => {
    // Reproduce "the flag cannot be placed on the canvas": drag a flag in a graph with no dragged cards yet and release
    const placed = mergeStructure(undefined, 'g1', { version: 2, positions: {}, flag: { x: 320, y: -40 } })
    expect(placed?.g1?.flag).toEqual({ x: 320, y: -40 })

    // Drag onto the flag again: a different spot, still the same ledger
    const moved = mergeStructure(placed, 'g1', { version: 2, positions: {}, flag: { x: 500, y: 120 } })
    expect(moved?.g1?.flag).toEqual({ x: 500, y: 120 })

    // Recall (flag=null becomes an empty table with no flag): the whole ledger is cleared, leaving no empty shell on the store
    expect(mergeStructure(moved, 'g1', { version: 2, positions: {} })).toBeUndefined()

    // Another goal's ledger is unaffected
    const two = mergeStructure(placed, 'g2', { version: 2, positions: { a: { x: 0, y: 0 } } })
    expect(Object.keys(two ?? {})).toEqual(['g1', 'g2'])
  })
})
