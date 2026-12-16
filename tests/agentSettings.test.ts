/**
 * Unit tests for super-tutor settings.
 *
 * Normalization is the only logic in this module and the easiest place to bypass:
 * setting.yaml can be hand-edited, and values written by older versions may leak in. Two
 * things are pinned here: type convergence of the permissions whitelist, and that retired
 * knobs (compact threshold / dev debug toggle / mcpServe public serving) do not survive in
 * the normalized result — they were written by old versions and their shape must not leak
 * into the new shape.
 */
import { describe, expect, it } from 'vitest'

import { DEFAULT_AGENT_SETTINGS, normalizeAgentSettings } from '../src/agent/settings'

describe('agent 设置的归一化', () => {
  it('什么都没有时给默认值（权限面已整体拆掉，不再有 allowedDirs）', () => {
    const s = normalizeAgentSettings(null)
    expect('permissions' in s).toBe(false)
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
    // The defaults themselves no longer expose these fields either
    expect('compact' in DEFAULT_AGENT_SETTINGS).toBe(false)
  })

  it('历史存档里的 permissions 字段被丢弃（不再回写）', () => {
    const s = normalizeAgentSettings({ permissions: { allowedDirs: [' E:\\docs '] } } as unknown as Parameters<typeof normalizeAgentSettings>[0])
    expect('permissions' in s).toBe(false)
  })
})
