// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppearanceCustomThemesSection } from '../src/components/settings/AppearanceCustomThemesSection'
import type { Appearance } from '../src/lib/appearance'
import type { CustomTheme } from '../src/lib/customTheme'
import { decodeTheme, encodeTheme } from '../src/lib/themeCodec'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const dusk: CustomTheme = {
  id: 'custom-dusk',
  name: 'Dusk',
  dark: true,
  colors: {
    paper: '#101418',
    card: '#171d24',
    ink: '#e8eef5',
    muted: '#9aa9b8',
    line: '#2b3540',
    accent: '#f08a4b',
  },
}

let host: HTMLElement | null = null
let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  if (root) act(() => root!.unmount())
  host?.remove()
  root = null
  host = null
  delete document.documentElement.dataset.theme
})

function allButtons(): HTMLButtonElement[] {
  return [...(host?.querySelectorAll('button') ?? [])]
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return allButtons().find((button) => button.textContent?.trim() === text)
}

function buttonByLabel(label: string): HTMLButtonElement | undefined {
  return allButtons().find((button) => button.getAttribute('aria-label') === label)
}

function renderSection(
  customThemes: CustomTheme[],
  onChange: (patch: Partial<Appearance>) => void,
  onToast: (msg: string) => void,
) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      createElement(AppearanceCustomThemesSection, {
        theme: 'custom',
        customThemeId: customThemes[0]?.id,
        customThemes,
        onChange,
        onToast,
      }),
    ),
  )
}

function setImportInput(value: string) {
  const input = host!.querySelector('input[placeholder="粘贴主题短码"]') as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('主题短码导出/导入 UI', () => {
  it('复制按钮把短码写进剪贴板，且能被自己的 decode 解回原主题', async () => {
    const onChange = vi.fn()
    const onToast = vi.fn()
    const writeTextMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
      writable: true,
    })

    renderSection([dusk], onChange, onToast)

    const copyButton = buttonByLabel('复制主题短码')
    expect(copyButton).toBeTruthy()
    await act(async () => copyButton!.click())

    expect(writeTextMock).toHaveBeenCalledTimes(1)
    const code = writeTextMock.mock.calls[0]![0] as string
    const decoded = decodeTheme(code)
    expect(decoded.ok).toBe(true)
    if (decoded.ok) {
      expect(decoded.theme.name).toBe(dusk.name)
      expect(decoded.theme.dark).toBe(dusk.dark)
      expect(decoded.theme.colors).toEqual(dusk.colors)
    }
    expect(onToast).toHaveBeenCalledWith('主题短码已复制到剪贴板')
  })

  it('导入：粘贴短码后新增主题并选中，同名自动加后缀', async () => {
    const onChange = vi.fn()
    const onToast = vi.fn()
    renderSection([dusk], onChange, onToast)

    const code = encodeTheme(dusk)
    // 展开导入行
    act(() => buttonByText('导入主题')!.click())

    await act(async () => setImportInput(code))
    const row = host!.querySelector('input[placeholder="粘贴主题短码"]')!.closest('.flex.flex-wrap')!
    const formButton = row.querySelector('button')!
    act(() => formButton.click())

    expect(onChange).toHaveBeenCalledTimes(1)
    const patch = onChange.mock.calls[0]![0] as {
      theme: string
      customThemeId: string
      customThemes: CustomTheme[]
    }
    expect(patch.customThemes).toHaveLength(2)
    expect(patch.theme).toBe('custom')
    expect(patch.customThemeId).toBe(patch.customThemes[1]!.id)
    expect(patch.customThemes[1]!.name).toBe('Dusk 2')
    expect(onToast).toHaveBeenCalledWith('已导入主题「Dusk 2」')
  })

  it('导入失败：提示错误且主题数量不变、不写坏现有主题', async () => {
    const onChange = vi.fn()
    const onToast = vi.fn()
    renderSection([dusk], onChange, onToast)

    act(() => buttonByText('导入主题')!.click())
    await act(async () => setImportInput('!!!not-a-code!!!'))
    const row = host!.querySelector('input[placeholder="粘贴主题短码"]')!.closest('.flex.flex-wrap')!
    const formButton = row.querySelector('button')!
    act(() => formButton.click())

    expect(onChange).not.toHaveBeenCalled()
    expect(onToast).toHaveBeenCalledWith('主题短码无效：包含非法字符或格式不正确')
    expect(host!.textContent).toContain('Dusk')
  })
})
