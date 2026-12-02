// 副栏形态：开关与宽度（见 workspace/agentPane）。纯状态机，不需要 DOM。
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
  subscribeAgentPane,
} from '../src/components/learn/workspace/agentPane'

describe('副栏形态的状态', () => {
  it('默认是关着的，宽度是默认值', () => {
    closeAgentPane()
    expect(getAgentPane()).toEqual({ open: false, pct: AGENT_PANE_DEFAULT_PCT })
  })

  it('打开只改开关，不动宽度；关闭也不动宽度', () => {
    closeAgentPane()
    setAgentPanePct(60)
    openAgentPane()
    expect(getAgentPane()).toEqual({ open: true, pct: 60 })
    closeAgentPane()
    // 关副栏只还原排布：宽度留着，下次拉开还是这个宽度
    expect(getAgentPane()).toEqual({ open: false, pct: 60 })
    setAgentPanePct(AGENT_PANE_DEFAULT_PCT)
  })

  it('宽度收口在上下限里，非法值回到默认', () => {
    expect(clampAgentPanePct(200)).toBe(AGENT_PANE_MAX_PCT)
    expect(clampAgentPanePct(-5)).toBe(AGENT_PANE_MIN_PCT)
    expect(clampAgentPanePct(Number.NaN)).toBe(AGENT_PANE_DEFAULT_PCT)
    // 拖拽传浮点：取一位小数，免得上下限附近出现 21.999999
    expect(clampAgentPanePct(33.3333)).toBe(33.3)
  })

  it('值没变就不通知（快照身份也不会变）', () => {
    closeAgentPane()
    const before = getAgentPane()
    let calls = 0
    const off = subscribeAgentPane(() => {
      calls += 1
    })
    openAgentPane()
    expect(calls).toBe(1)
    const opened = getAgentPane()
    expect(opened).not.toBe(before)
    // 已经开着时再点一次交付项：不重建快照，订阅方不白重渲染
    openAgentPane()
    expect(calls).toBe(1)
    expect(getAgentPane()).toBe(opened)
    off()
    closeAgentPane()
    expect(calls).toBe(1)
    expect(getAgentPane().open).toBe(false)
  })
})
