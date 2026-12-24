// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppearanceCustomThemesSection } from '../src/components/settings/AppearanceCustomThemesSection'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement | null = null
let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  if (root) act(() => root!.unmount())
  host?.remove()
  root = null
  host = null
  delete document.documentElement.dataset.theme
})

function buttonByText(text: string): HTMLButtonElement {
  const found = [...(host?.querySelectorAll('button') ?? [])].find(
    (button) => button.textContent?.trim() === text,
  )
  if (!found) throw new Error(`button not found: ${text}`)
  return found as HTMLButtonElement
}

describe('自定义主题设置区', () => {
  it('新建主题并保存时交给外观层应用', () => {
    const onChange = vi.fn()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() =>
      root!.render(
        createElement(AppearanceCustomThemesSection, {
          theme: 'system',
          customThemeId: undefined,
          customThemes: [],
          onChange,
          onToast: () => undefined,
        }),
      ),
    )

    act(() => buttonByText('新建主题').click())
    expect(host.textContent).toContain('主题预览')
    act(() => buttonByText('保存并应用').click())

    expect(onChange).toHaveBeenCalledTimes(1)
    const patch = onChange.mock.calls[0][0] as {
      theme: string
      customThemeId: string
      customThemes: Array<{ id: string; name: string }>
    }
    expect(patch.theme).toBe('custom')
    expect(patch.customThemes).toHaveLength(1)
    expect(patch.customThemeId).toBe(patch.customThemes[0].id)
    expect(patch.customThemes[0].name).toBe('我的主题')
  })
})