import { describe, expect, it } from 'vitest'
import { fitWindowBoundsToWorkAreas, type WorkArea } from '../electron/app/windowBounds'
import { fitExplorerRect } from '../src/components/learn/resource-explorer/floatingExplorerBounds'

const PRIMARY: WorkArea = { x: 0, y: 0, width: 1920, height: 1040 }
const MIN = { minWidth: 960, minHeight: 640 }

describe('窗口恢复位置与尺寸适配', () => {
  it('正常范围内的已保存窗口保持不动', () => {
    expect(fitWindowBoundsToWorkAreas({ x: 120, y: 80, width: 1280, height: 860 }, [PRIMARY], MIN)).toEqual({
      x: 120,
      y: 80,
      width: 1280,
      height: 860,
    })
  })

  it('从大显示器回到 1080p 时收缩到工作区并保持居中约束', () => {
    expect(
      fitWindowBoundsToWorkAreas({ x: 100, y: 50, width: 2240, height: 1320 }, [PRIMARY], MIN),
    ).toEqual({ x: 0, y: 0, width: 1920, height: 1040 })
  })

  it('窗口完全位于已断开的显示器时回落到主屏居中', () => {
    expect(
      fitWindowBoundsToWorkAreas({ x: 2600, y: 120, width: 1200, height: 800 }, [PRIMARY], MIN),
    ).toEqual({ x: 360, y: 120, width: 1200, height: 800 })
  })

  it('多显示器时留在重叠面积最大的副屏上', () => {
    const secondary: WorkArea = { x: 1920, y: 0, width: 2560, height: 1400 }
    expect(
      fitWindowBoundsToWorkAreas({ x: 2200, y: 100, width: 1400, height: 1000 }, [PRIMARY, secondary], MIN),
    ).toEqual({ x: 2200, y: 100, width: 1400, height: 1000 })
  })

  it('支持位于主屏左侧的负坐标副屏', () => {
    const left: WorkArea = { x: -2560, y: 0, width: 2560, height: 1440 }
    expect(
      fitWindowBoundsToWorkAreas({ x: -2300, y: 100, width: 1400, height: 1000 }, [PRIMARY, left], MIN),
    ).toEqual({ x: -2300, y: 100, width: 1400, height: 1000 })
  })

  it('仅部分露出的窗口会被拉回工作区', () => {
    expect(
      fitWindowBoundsToWorkAreas({ x: -300, y: 50, width: 1280, height: 800 }, [PRIMARY], MIN),
    ).toEqual({ x: 0, y: 50, width: 1280, height: 800 })
  })

  it('未保存过位置的窗口在主屏居中，小于最小尺寸时按工作区兜底', () => {
    expect(fitWindowBoundsToWorkAreas({ width: 1280, height: 860 }, [PRIMARY], MIN)).toEqual({
      x: 320,
      y: 90,
      width: 1280,
      height: 860,
    })
    const tiny: WorkArea = { x: 0, y: 0, width: 800, height: 600 }
    expect(fitWindowBoundsToWorkAreas({ width: 1280, height: 860 }, [tiny], MIN)).toEqual({
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    })
  })
})

describe('浮动资源管理器视口适配', () => {
  it('足够大的窗口保持默认尺寸和位置', () => {
    expect(fitExplorerRect({ left: 24, top: 72, width: 330, height: 750 }, { w: 1600, h: 1000 })).toEqual({
      left: 24,
      top: 72,
      width: 330,
      height: 750,
    })
  })

  it('960×640 窗口中收缩高度并保持在顶栏下方', () => {
    expect(fitExplorerRect({ left: 24, top: 72, width: 330, height: 750 }, { w: 960, h: 640 })).toEqual({
      left: 24,
      top: 48,
      width: 330,
      height: 584,
    })
  })

  it('越界位置会被拉回视口内', () => {
    expect(fitExplorerRect({ left: 900, top: 900, width: 330, height: 750 }, { w: 960, h: 640 })).toEqual({
      left: 622,
      top: 48,
      width: 330,
      height: 584,
    })
  })

  it('存储的尺寸仍受面板最大尺寸约束', () => {
    expect(fitExplorerRect({ left: 0, top: 0, width: 500, height: 1200 }, { w: 1600, h: 1400 })).toMatchObject({
      width: 400,
      height: 1100,
    })
  })
})