import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '../src/i18n'
import { buildWorkflowDispatchMessage } from '../src/learn/roleWork/workflowDispatchMessage'

afterEach(() => {
  setLocale('zh')
})

describe('workflow dispatch message', () => {
  it('builds the group ticket and collapsible instruction card with startup parameters in English', () => {
    setLocale('en')
    const dispatch = buildWorkflowDispatchMessage({
      roleName: 'TutorTurtle',
      label: 'Start lecture',
      instruction: '## Use the "Start lecture" workflow.\n- Target node: n1',
      params: { target: 'n1', count: 3 },
    })
    expect(dispatch.body).toBe(
      '@TutorTurtle [External workflow · Start lecture] was dispatched to you by the dispatcher; please handle it.',
    )
    expect(dispatch.extra.title).toBe('Workflow instruction · Start lecture')
    expect(dispatch.extra.text).toContain('## Use the "Start lecture" workflow.')
    expect(dispatch.extra.text).toContain('### Startup parameters')
    expect(dispatch.extra.text).toContain('- target: n1')
    expect(dispatch.extra.text).toContain('- count: 3')
  })

  it('truncates oversized parameter values with a localized omission note', () => {
    setLocale('en')
    const long = 'x'.repeat(520)
    const dispatch = buildWorkflowDispatchMessage({
      roleName: 'DesignTurtle',
      label: 'Generate file content',
      instruction: '## Workflow',
      params: { url: long },
    })
    expect(dispatch.extra.text).toContain('… (20 characters omitted)')
  })

  it('keeps the Chinese source wording under the zh locale', () => {
    setLocale('zh')
    const dispatch = buildWorkflowDispatchMessage({
      roleName: '导师龟',
      label: 'Start lecture',
      instruction: '## Use workflow',
      params: { target: 'n1' },
    })
    expect(dispatch.body).toBe('@导师龟 【外部工作流 · Start lecture】已由分发器派给你，请处理。')
    expect(dispatch.extra.title).toBe('工作流指令 · Start lecture')
    expect(dispatch.extra.text).toContain('### 启动参数')
  })
})