// @vitest-environment happy-dom
//
// 被分离出去的两页应用（设置 / 智能体）长什么样（见 workspace/AppPageEntries）。
// 钉住用户 2026-12-02 的三条：样式与页签一致（用同一个 moji-tab 类）、排在页签栏最前面
// （设置在前、智能体在后，两者都在文档页签之前）、激活态由外部传（顶栏形态共享全局激活）。
import { describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { AppPageEntries } from '../src/components/learn/workspace/AppPageEntries'

// React 19 的 act() 要这一条才认「当前环境支持 act」，否则每个用例都往 stderr 刷警告
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

async function renderEntries(active: 'settings' | 'agentTeam' | null, handlers?: {
  onOpenSettings?: () => void
  onOpenAgentTeam?: () => void
}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <AppPageEntries
        active={active}
        onOpenSettings={handlers?.onOpenSettings ?? (() => {})}
        onOpenAgentTeam={handlers?.onOpenAgentTeam ?? (() => {})}
      />,
    )
  })
  return {
    host,
    entries: [...host.querySelectorAll('[role="tab"]')] as HTMLElement[],
    cleanup: async () => {
      await act(async () => root.unmount())
      host.remove()
    },
  }
}

describe('设置 / 智能体两颗应用页入口', () => {
  it('顺序是「设置、智能体」，且都排在文档页签之前（它们就是栏首那一段）', async () => {
    const { entries, cleanup } = await renderEntries(null)
    expect(entries.map((e) => e.textContent?.trim())).toEqual(['设置', '智能体'])
    // 全体子节点的第一个就是应用页那一段（后面才是页签条与分隔线）
    const first = entries[0].parentElement
    expect(first).toBeTruthy()
    expect(first!.children.length).toBe(2)
    await cleanup()
  })

  it('外观与页签同一套：moji-tab 类 + 撑满整条栏', async () => {
    const { entries, cleanup } = await renderEntries(null)
    for (const e of entries) {
      expect(e.className).toContain('moji-tab')
      expect(e.className).toContain('h-full')
      // 没被点亮时是页签的常态底色（不是图标按钮那种小尺寸样式）
      expect(e.className).toContain('text-ink-soft')
      expect(e.getAttribute('aria-selected')).toBe('false')
    }
    await cleanup()
  })

  it('激活态由外部给：点亮哪一页就抬哪一枚，与页签激活是同一个「亮」的样子', async () => {
    for (const kind of ['settings', 'agentTeam'] as const) {
      const { entries, cleanup } = await renderEntries(kind)
      const lit = entries.find((e) => e.textContent?.trim() === (kind === 'settings' ? '设置' : '智能体'))
      const dim = entries.find((e) => e !== lit)
      expect(lit!.getAttribute('aria-selected')).toBe('true')
      expect(lit!.className).toContain('bg-card')
      expect(dim!.getAttribute('aria-selected')).toBe('false')
      await cleanup()
    }
  })

  it('点哪一枚就开哪一页', async () => {
    const onOpenSettings = vi.fn()
    const onOpenAgentTeam = vi.fn()
    const { entries, cleanup } = await renderEntries(null, { onOpenSettings, onOpenAgentTeam })
    await act(async () => {
      entries[0].click()
      entries[1].click()
    })
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
    expect(onOpenAgentTeam).toHaveBeenCalledTimes(1)
    await cleanup()
  })
})
