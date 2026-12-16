// Side-pane state (see workspace/agentPane): open flag, width, and the pane's **own active tab**.
//
// Three things are pinned down here; they are the mechanical guarantee that "active state is split apart":
// 1. Pane activation and global activation are two fields (pane in agentPane.tabId, global in docArea.active);
// 2. Opening the pane brings only that one tab in, leaving the width untouched;
// 3. No notification when the value is unchanged; subscribers (GroupBodyHost) do not re-render for nothing.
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
    // Closing the pane only restores layout: width and that tab are kept, so reopening continues from it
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
    // Clicking a delivery item while already open: swap the body, do not rebuild the "open" action
    openAgentPane('f:file-2')
    expect(getAgentPane().open).toBe(true)
  })

  it('宽度收口在上下限里，非法值回到默认', () => {
    expect(clampAgentPanePct(200)).toBe(AGENT_PANE_MAX_PCT)
    expect(clampAgentPanePct(-5)).toBe(AGENT_PANE_MIN_PCT)
    expect(clampAgentPanePct(Number.NaN)).toBe(AGENT_PANE_DEFAULT_PCT)
    // Drag passes floats: round to one decimal so values near the limits do not become 25.999999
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
    // Already open with this body: clicking again must not notify (subscribers do not re-render for nothing)
    openAgentPane('n:doc-1')
    expect(calls).toBe(1)
    expect(getAgentPane()).toBe(opened)
    // Swapping to a different body counts as a change
    setAgentPaneTab('n:doc-2')
    expect(calls).toBe(2)
    expect(getAgentPane()).not.toBe(opened)
    off()
    closeAgentPane()
    expect(calls).toBe(2)
    expect(getAgentPane().open).toBe(false)
  })
})
