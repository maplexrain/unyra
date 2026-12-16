// @vitest-environment happy-dom
/**
 * Single-agent settings · file-content spec library: renders the registry as-is
 * (list + skeleton / guide / sample / validation items).
 * This page is the registry behind the topology "content generation" button;
 * entries must map one-to-one to FILE_CONTENT_SPEC_IDS.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { FileSpecTab } from '../src/components/learn/agent-team/agentSettings/FileSpecTab'
import { FILE_CONTENT_SPEC_IDS, getFileContentSpec } from '../src/learn/fileContent/specs'

let host: HTMLDivElement | null = null
let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  host = null
  root = null
})

function mount(): void {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(createElement(FileSpecTab)))
}

describe('文件内容生成说明库页', () => {
  it('列全注册表里的每一类，并默认展开第一类的写法', () => {
    mount()
    expect(host!.textContent).toContain('文件内容生成说明库')
    expect(host!.textContent).toContain('已注册 3 类')
    for (const id of FILE_CONTENT_SPEC_IDS) {
      expect(host!.textContent).toContain(getFileContentSpec(id)!.label)
    }
    const first = getFileContentSpec(FILE_CONTENT_SPEC_IDS[0]!)!
    expect(host!.textContent).toContain(first.schema.slice(0, 12))
    expect(host!.textContent).toContain('校验器检查项：')
  })

  it('点另一类就换成那一类的骨架与样例', () => {
    mount()
    const examLabel = getFileContentSpec('exam')!.label
    const button = [...host!.querySelectorAll('button')].find((b) => b.textContent?.includes(examLabel))
    expect(button).toBeTruthy()
    act(() => button!.click())
    const exam = getFileContentSpec('exam')!
    expect(host!.textContent).toContain(exam.example.slice(0, 12))
    expect(host!.textContent).toContain(exam.validator)
  })

  it('按扩展名筛选后只剩匹配的类型', () => {
    mount()
    const input = host!.querySelector('input')!
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, '.lesson.xml')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host!.textContent).toContain(getFileContentSpec('classroom')!.label)
    expect(host!.textContent).not.toContain(getFileContentSpec('exam')!.label)
  })
})