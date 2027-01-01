import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('设置页内容限宽', () => {
  it('只限制右侧内容列，左栏 tab 与顶栏保持铺满', () => {
    const css = readFileSync('src/styles/workspace.css', 'utf8')
    const panel = readFileSync('src/components/settings/SettingsPanel.tsx', 'utf8')
    const agentPanel = readFileSync('src/components/AgentSettingsPanel.tsx', 'utf8')
    expect(panel).toContain('settings-column flex min-h-0 min-w-0 flex-1 flex-col')
    expect(panel).toContain('w-[280px]')
    // Global agent settings shares the same 280px left sidebar width.
    expect(agentPanel).toContain('w-[280px]')
    expect(agentPanel).not.toContain('w-[196px]')
    expect(css).toMatch(
      /\.settings-flat \.settings-column > :not\(header\)\s*\{[^}]*max-width:\s*880px/s,
    )
    expect(css).toMatch(/\.settings-flat \.settings-page-body\s*\{[^}]*max-width:\s*880px/s)
    // The left sidebar / top bar do not take this width limit
    expect(css).not.toMatch(/\.settings-flat\s*>\s*\{[^}]*max-width/s)
  })
})
