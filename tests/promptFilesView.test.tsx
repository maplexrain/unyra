// @vitest-environment happy-dom
/**
 * Settings page system prompt list: the same runtime concatenated result must appear below the list.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { countPromptWords } from '../src/lib/promptWordCount'
import { PromptFilesView } from '../src/components/learn/agent-team/PromptFilesView'
import { buildPromptFileSystem, listPromptFiles } from '../src/learn/ai/promptFiles'
import { DEFAULT_PROMPT_FILE_SETTINGS } from '../src/agent/promptFiles'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PromptFilesView', () => {
  it('在文件列表下显示拼接后的提示词预览', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(PromptFilesView, {
          agentId: 'tutor',
          settings: DEFAULT_PROMPT_FILE_SETTINGS,
          onChange: vi.fn(),
        }),
      )
    })
    const expected = buildPromptFileSystem('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS)
    const preview = host.querySelector('[data-prompt-preview] pre')
    expect(preview).not.toBeNull()
    expect(preview?.textContent?.trim().slice(0, 40)).toBe(expected.trim().slice(0, 40))
    expect(host.querySelector('[data-prompt-preview]')?.textContent).toContain('拼接后的提示词预览')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('每一份文件都显示自己的词数', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(PromptFilesView, {
          agentId: 'tutor',
          settings: DEFAULT_PROMPT_FILE_SETTINGS,
          onChange: vi.fn(),
        }),
      )
    })
    const files = listPromptFiles('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS)
    const counts = Array.from(host.querySelectorAll('[data-prompt-file-words]')).map(
      (node) => node.textContent?.trim() ?? '',
    )
    expect(counts).toHaveLength(files.length)
    expect(counts[0]).toBe(`${countPromptWords(files[0].content)} 词`)
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('点击提示词项原地展开内容，不打开独立页面', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onOpenFile = vi.fn()
    act(() => {
      root.render(
        createElement(PromptFilesView, {
          agentId: 'tutor',
          settings: DEFAULT_PROMPT_FILE_SETTINGS,
          onChange: vi.fn(),
          onOpenFile,
        }),
      )
    })
    const files = listPromptFiles('tutor', 'role', DEFAULT_PROMPT_FILE_SETTINGS).filter((f) => !f.inline)
    const row = host.querySelector('[data-prompt-file-row]') as HTMLElement
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('[data-prompt-file-content]')).toBeNull()

    act(() => {
      row.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    expect(onOpenFile).not.toHaveBeenCalled()
    expect(row.getAttribute('aria-expanded')).toBe('true')
    const content = host.querySelector('[data-prompt-file-content]')
    expect(content).not.toBeNull()
    expect(content?.textContent).toContain(files[0].content.trim().slice(0, 30))

    act(() => {
      row.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    expect(host.querySelector('[data-prompt-file-content]')).toBeNull()
    expect(row.getAttribute('aria-expanded')).toBe('false')

    act(() => {
      root.unmount()
    })
    host.remove()
  })
})
