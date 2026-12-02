// 副栏形态的状态（见 workspace/agentPane）：开关、宽度、**副栏自己的激活页签**。
//
// 这里钉住三件事，它们正是「激活态分家」的机械保证：
// 1. 副栏的激活与全局激活是两个字段（副栏在 agentPane.tabId，全局在 docArea 的 active）；
// 2. 打开副栏时只带这一枚页签进来，不碰宽度；
// 3. 值不变就不通知，订阅方（GroupBodyHost）不会白重渲染。
import { describe, expect, it } from 'vitest'
import {
  AGENT_PANE_DEFAULT_PCT,
  AGENT_PANE_MAX_PCT,
  AGENT_PANE_MIN_PCT,
  clampAgentPanePct,
  closeAgentPane,
  getAgentPane,
  openAgentPane,
  setAgentPanePct,
  setAgentPaneTab,
  subscribeAgentPane,
} from '../src/components/learn/workspace/agentPane'

describe('副栏形态的状态', () => {
  it('默认是关着的，宽度是默认值，没有激活页签', () => {
    closeAgentPane()
    setAgentPaneTab(null)
    expect(getAgentPane()).toEqual({
      open: false,
      pct: AGENT_PANE_DEFAULT_PCT,
      tabId: null,
    })
  })

  it('打开时带上副栏自己的激活页签，不动宽度；关闭也不动宽度', () => {
    closeAgentPane()
    setAgentPanePct(60)
    openAgentPane('n:doc-1')
    expect(getAgentPane()).toEqual({ open: true, pct: 60, tabId: 'n:doc-1' })
    closeAgentPane()
    // 关副栏只还原排布：宽度与那一枚页签都留着，下次拉开还从它继续
    expect(getAgentPane()).toEqual({ open: false, pct: 60, tabId: 'n:doc-1' })
    setAgentPanePct(AGENT_PANE_DEFAULT_PCT)
  })

  it('副栏里切页签只换 tabId，「开着」与宽度都不动', () => {
    closeAgentPane()
    openAgentPane('n:doc-1')
    setAgentPaneTab('f:file-2')
    expect(getAgentPane()).toEqual({
      open: true,
      pct: AGENT_PANE_DEFAULT_PCT,
      tabId: 'f:file-2',
    })
    // 已经开着时再点一次交付项：换正文，不重建「开」这件事
    openAgentPane('f:file-2')
    expect(getAgentPane().open).toBe(true)
  })

  it('宽度收口在上下限里，非法值回到默认', () => {
    expect(clampAgentPanePct(200)).toBe(AGENT_PANE_MAX_PCT)
    expect(clampAgentPanePct(-5)).toBe(AGENT_PANE_MIN_PCT)
    expect(clampAgentPanePct(Number.NaN)).toBe(AGENT_PANE_DEFAULT_PCT)
    // 拖拽传浮点：取一位小数，免得上下限附近出现 25.999999
    expect(clampAgentPanePct(33.3333)).toBe(33.3)
  })

  it('值没变就不通知（快照身份也不会变）', () => {
    closeAgentPane()
    setAgentPaneTab(null)
    const before = getAgentPane()
    let calls = 0
    const off = subscribeAgentPane(() => {
      calls += 1
    })
    openAgentPane('n:doc-1')
    expect(calls).toBe(1)
    const opened = getAgentPane()
    expect(opened).not.toBe(before)
    // 已经开着、正文也是这一枚：再点一次交付项不该通知（订阅方不白重渲染）
    openAgentPane('n:doc-1')
    expect(calls).toBe(1)
    expect(getAgentPane()).toBe(opened)
    // 换一枚正文才算变化
    setAgentPaneTab('n:doc-2')
    expect(calls).toBe(2)
    expect(getAgentPane()).not.toBe(opened)
    off()
    closeAgentPane()
    expect(calls).toBe(2)
    expect(getAgentPane().open).toBe(false)
  })
})
