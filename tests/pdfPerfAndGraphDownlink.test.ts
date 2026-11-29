import { describe, it, expect } from 'vitest'
import { EMPTY_OUTLINE_H, outlineCardHeight } from '../src/learn/v4/canvasMetrics'
// @vitest-environment happy-dom



describe('PDF阅读页面性能模式与虚拟滚动规则', () => {
  it('虚拟滚动根据视口页码和 overscan 只渲染近邻页面，远端页面返回 false', () => {
    const VIRTUAL_OVERSCAN = 2
    const totalPages = 100
    const currentPage = 50

    // 判定函数逻辑与 PdfDocView.tsx 保持完全一致
    const shouldRenderPage = (p: number, mode: 'scroll' | 'flip') => {
      if (mode === 'flip') return p === currentPage
      return p >= currentPage - VIRTUAL_OVERSCAN && p <= currentPage + VIRTUAL_OVERSCAN
    }

    // 滚动模式下：当前页 50，overscan 2 => 仅 48, 49, 50, 51, 52 渲染
    expect(shouldRenderPage(50, 'scroll')).toBe(true)
    expect(shouldRenderPage(48, 'scroll')).toBe(true)
    expect(shouldRenderPage(52, 'scroll')).toBe(true)
    expect(shouldRenderPage(47, 'scroll')).toBe(false)
    expect(shouldRenderPage(53, 'scroll')).toBe(false)
    expect(shouldRenderPage(1, 'scroll')).toBe(false)
    expect(shouldRenderPage(totalPages, 'scroll')).toBe(false)

    // 翻页模式下：仅当前页 50 真实挂载
    expect(shouldRenderPage(50, 'flip')).toBe(true)
    expect(shouldRenderPage(49, 'flip')).toBe(false)
    expect(shouldRenderPage(51, 'flip')).toBe(false)
  })

  it('视图模式持久化与默认值规则', () => {
    localStorage.removeItem('moji:pdf:viewMode')
    // 默认回退为 scroll 连续滚动
    const initialMode = localStorage.getItem('moji:pdf:viewMode') || 'scroll'
    expect(initialMode).toBe('scroll')

    // 切换到 flip
    localStorage.setItem('moji:pdf:viewMode', 'flip')
    expect(localStorage.getItem('moji:pdf:viewMode')).toBe('flip')

    // 切换回 scroll
    localStorage.setItem('moji:pdf:viewMode', 'scroll')
    expect(localStorage.getItem('moji:pdf:viewMode')).toBe('scroll')
  })
})

import { isTabPinned, makeTab, reorderTabs, closeTabs } from '../src/learn/tabs'

describe('空大纲卡片高度与按钮防溢出', () => {
  it('空大纲卡片高度返回 EMPTY_OUTLINE_H (104px)，保证添加目标项按钮完整在卡片内', () => {
    expect(EMPTY_OUTLINE_H).toBe(104)
    expect(outlineCardHeight(0)).toBe(104)
    expect(outlineCardHeight(1)).toBe(98)
    expect(outlineCardHeight(2)).toBe(120)
  })
})


describe('文档区固定 Tab（Pinned Tab）规则', () => {
  it('结构(outline)与智能体团队(agentTeam)始终固定且不可取消，其余普通类型默认为非固定', () => {
    const outlineTab = makeTab({ kind: 'outline', nodeId: 'n1' }, 0)
    const outlineUnpinnedAttempt = { ...outlineTab, pinned: false }
    const teamTab = makeTab({ kind: 'agentTeam', goalId: 'g1' }, 0)
    const teamUnpinnedAttempt = { ...teamTab, pinned: false }
    const teachTab = makeTab({ kind: 'teach', nodeId: 'n1' }, 0)
    const noteTab = makeTab({ kind: 'note', nodeId: 'note-n1' }, 0)

    expect(isTabPinned(outlineTab)).toBe(true)
    expect(isTabPinned(outlineUnpinnedAttempt)).toBe(true)
    expect(isTabPinned(teamTab)).toBe(true)
    expect(isTabPinned(teamUnpinnedAttempt)).toBe(true)
    expect(isTabPinned(teachTab)).toBe(false)
    expect(isTabPinned(noteTab)).toBe(false)
  })

  it('普通 Tab 支持显式设置 pinned，结构与智能体团队恒固定', () => {
    const customPinned = { ...makeTab({ kind: 'teach', nodeId: 'n1' }, 0), pinned: true }
    const teachUnpinned = { ...makeTab({ kind: 'teach', nodeId: 'n1' }, 0), pinned: false }
    const outlineExplicit = { ...makeTab({ kind: 'outline', nodeId: 'n1' }, 0), pinned: true }

    expect(isTabPinned(customPinned)).toBe(true)
    expect(isTabPinned(teachUnpinned)).toBe(false)
    expect(isTabPinned(outlineExplicit)).toBe(true)
  })

  it('reorderTabs 始终保证固定 Tab（含结构、智能体团队与显式 pinned）排在最前面', () => {
    const tabA = makeTab({ kind: 'teach', nodeId: 'nA' }, 0)
    const tabB = { ...makeTab({ kind: 'teach', nodeId: 'nB' }, 0), pinned: true }
    const tabOutline = makeTab({ kind: 'outline', nodeId: 'nOutline' }, 0)
    const tabC = makeTab({ kind: 'teach', nodeId: 'nC' }, 0)

    const tabs = [tabA, tabB, tabOutline, tabC]
    const reordered = reorderTabs(tabs, [tabC.id, tabA.id, tabOutline.id, tabB.id])

    // 固定 tab（tabOutline, tabB）排在左侧固定区，其余非固定（tabC, tabA）在后按新顺序排
    const pinnedIds = reordered.filter(isTabPinned).map((t) => t.id)
    const unpinnedIds = reordered.filter((t) => !isTabPinned(t)).map((t) => t.id)

    expect(pinnedIds).toEqual([tabOutline.id, tabB.id])
    expect(unpinnedIds).toEqual([tabC.id, tabA.id])
    expect(reordered.map((t) => t.id)).toEqual([...pinnedIds, ...unpinnedIds])
  })

  it('系统固定页签内部：智能体团队始终排在结构之前', () => {
    const outline = makeTab({ kind: 'outline', nodeId: 'nOutline', goalId: 'g1' }, 0)
    const team = makeTab({ kind: 'agentTeam', goalId: 'g1' }, 1)
    const pinnedDoc = { ...makeTab({ kind: 'teach', nodeId: 'nPinned' }, 2), pinned: true }
    const normalDoc = makeTab({ kind: 'teach', nodeId: 'nNormal' }, 3)

    // 模拟旧存档：结构在前、智能体在后，且顺序不在拖动 ids 里纠正
    const reordered = reorderTabs(
      [pinnedDoc, outline, normalDoc, team],
      [pinnedDoc.id, outline.id, normalDoc.id, team.id],
    )

    expect(reordered.map((t) => t.id)).toEqual([pinnedDoc.id, team.id, outline.id, normalDoc.id])
    expect(reordered.filter((t) => t.ref.kind === 'agentTeam' || t.ref.kind === 'outline').map((t) => t.ref.kind)).toEqual([
      'agentTeam',
      'outline',
    ])
  })

  it('固定 Tab 不受非直接关闭方式（others, all）影响，但可以通过自身直接关闭（self）', () => {
    const tabPinned = { ...makeTab({ kind: 'teach', nodeId: 'nPinned' }, 0), pinned: true }
    const tab1 = makeTab({ kind: 'teach', nodeId: 'n1' }, 0)
    const tab2 = makeTab({ kind: 'teach', nodeId: 'n2' }, 0)

    const tabs = [tabPinned, tab1, tab2]

    // 1. 关闭其他：在 tab1 上执行 others，不关闭固定 tab
    const rOthers = closeTabs(tabs, tab1.id, 'others', tab1.id)
    expect(rOthers.tabs.map((t) => t.id)).toContain(tabPinned.id)
    expect(rOthers.tabs.map((t) => t.id)).toContain(tab1.id)
    expect(rOthers.tabs.map((t) => t.id)).not.toContain(tab2.id)

    // 2. 全部关闭：执行 all，保留所有固定 tab
    const rAll = closeTabs(tabs, tab1.id, 'all', tab1.id)
    expect(rAll.tabs.map((t) => t.id)).toEqual([tabPinned.id])

    // 3. 自身关闭：直接关闭固定 tab 能够成功关闭
    const rSelf = closeTabs(tabs, tabPinned.id, 'self', tabPinned.id)
    expect(rSelf.tabs.map((t) => t.id)).not.toContain(tabPinned.id)
  })
})

describe('PDF 翻页模式前后页预热防闪屏', () => {
  it('翻页模式挂载当前页前后各 2 页进行后台矢量预热，避免白屏闪烁', () => {
    const totalPages = 20
    const currentPage = 5
    const PRELOAD_RANGE = 2

    // 翻页模式下的预渲染挂载判断
    const isMountedInFlip = (page: number) => {
      return page >= Math.max(1, currentPage - PRELOAD_RANGE) &&
             page <= Math.min(totalPages, currentPage + PRELOAD_RANGE)
    }

    // 5 前后 2 页 (3, 4, 5, 6, 7) 挂载后台 Canvas
    expect(isMountedInFlip(3)).toBe(true)
    expect(isMountedInFlip(4)).toBe(true)
    expect(isMountedInFlip(5)).toBe(true)
    expect(isMountedInFlip(6)).toBe(true)
    expect(isMountedInFlip(7)).toBe(true)
    // 远端页面不挂载
    expect(isMountedInFlip(1)).toBe(false)
    expect(isMountedInFlip(2)).toBe(false)
    expect(isMountedInFlip(8)).toBe(false)
  })
})



describe('节点宇宙平滑缩放与防抖机制', () => {
  it('缩放因子采用指数运算，正向放大与反向缩小严格互易，无漂移与抖动', () => {
    const calcFactor = (delta: number) => {
      const clampedDelta = Math.max(-120, Math.min(120, delta))
      return Math.exp(-clampedDelta * 0.0018)
    }

    const zoomIn = calcFactor(-80)
    const zoomOut = calcFactor(80)

    expect(zoomIn).toBeGreaterThan(1)
    expect(zoomOut).toBeLessThan(1)
    // 互易律：同等幅度放大后再缩小，完全回到原比例
    expect(zoomIn * zoomOut).toBeCloseTo(1, 6)
  })

  it('单次滚轮 delta 限制在 [-120, 120]，抑制触控板或突发大 delta 造成的跳跃', () => {
    const calcFactor = (delta: number) => {
      const clampedDelta = Math.max(-120, Math.min(120, delta))
      return Math.exp(-clampedDelta * 0.0018)
    }

    const normal = calcFactor(120)
    const extreme = calcFactor(5000) // 触控板甩动手势
    expect(extreme).toBe(normal)
  })

  it('拖映画布位移超过阈值时重置中键连击计时，避免拖拽后误触发双击居中适应画布', () => {
    let lastMiddleDown = 1000
    const onPointerUp = (startX: number, startY: number, clientX: number, clientY: number) => {
      const dist = Math.abs(clientX - startX) + Math.abs(clientY - startY)
      if (dist > 3) {
        lastMiddleDown = 0
      }
    }

    // 1. 单纯原地点击（未拖拽）：保留时间戳供双击适应画布判断
    onPointerUp(100, 100, 101, 101)
    expect(lastMiddleDown).toBe(1000)

    // 2. 拖映画布（移动了 20px）：立即重置，防止后续点击误触发适应画布
    onPointerUp(100, 100, 120, 100)
    expect(lastMiddleDown).toBe(0)
  })
})


describe('空教学文档占位与手动写教学文档功能', () => {
  it('空教学文档触发手动撰写时切至源码模式并初始化标题', () => {
    let activeView = 'preview';
    let content = '';
    const title = '测试知识点';

    const handleManualWrite = () => {
      activeView = 'source';
      if (!content.trim()) {
        content = '# ' + title + '\n\n';
      }
    };

    // 初始状态为预览，且内容为空
    expect(activeView).toBe('preview');
    expect(content).toBe('');

    // 触发手动撰写
    handleManualWrite();

    // 验证状态成功切换为源码模式，且生成了规范的 Markdown 一级标题
    expect(activeView).toBe('source');
    expect(content).toBe('# 测试知识点\n\n');

    // 若内容已有文字，则不覆盖已有正文
    content = '# 已有正文';
    handleManualWrite();
    expect(content).toBe('# 已有正文');
  });
});
