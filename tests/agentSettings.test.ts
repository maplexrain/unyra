/**
 * 超级导师设置的单元用例。
 *
 * 归一化是这个模块唯一的逻辑，也是最容易被绕过的一处：setting.yaml 是人手能改的，
 * 旧版本写进去的值也可能带上来。这里钉两件事：权限白名单的类型收敛，
 * 以及「已经下线的旋钮」（compact 压缩阈值 / dev 调试开关 / mcpServe 对外服务）
 * 不会残留在归一化结果里——它们是旧版本写的，形状不该漏进新形状。
 */
import { describe, expect, it } from 'vitest'

import { DEFAULT_AGENT_SETTINGS, normalizeAgentSettings } from '../src/agent/settings'

describe('agent 设置的归一化', () => {
  it('什么都没有时给默认值：空权限白名单', () => {
    const s = normalizeAgentSettings(null)
    expect(s.permissions?.allowedDirs).toEqual([])
    expect(normalizeAgentSettings(undefined).permissions?.allowedDirs).toEqual([])
    expect(normalizeAgentSettings({}).promptFiles).toBeTruthy()
  })

  it('已下线的旧字段（compact / dev / mcpServe）不会被带进新形状', () => {
    const s = normalizeAgentSettings({
      compact: { auto: false, threshold: 0.1 },
      dev: { contextDebugger: true },
      mcpServe: { enabled: true },
    }) as unknown as Record<string, unknown>
    expect('compact' in s).toBe(false)
    expect('dev' in s).toBe(false)
    expect('mcpServe' in s).toBe(false)
    // 默认值本身也不再宣称这几个字段
    expect('compact' in DEFAULT_AGENT_SETTINGS).toBe(false)
  })

  it('permissions 权限白名单字段归一化为有效字符串数组', () => {
    const s = normalizeAgentSettings({ permissions: { allowedDirs: [' E:\\docs ', '', 123 as unknown as string] } })
    expect(s.permissions?.allowedDirs).toEqual(['E:\\docs', '123'])
    const sEmpty = normalizeAgentSettings({})
    expect(sEmpty.permissions?.allowedDirs).toEqual([])
  })
})
