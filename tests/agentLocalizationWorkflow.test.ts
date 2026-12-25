import { afterEach, describe, expect, it } from 'vitest'
import { setLocale, t } from '../src/i18n'
import { defaultAgentNameOf } from '../src/agent/agentProfile'
import { normalizeAgentSettings } from '../src/agent/settings'
import { workflowsOfAgent } from '../src/agent/workflow/registry'
import { localizeWorkflowForDisplay } from '../src/agent/workflow/display'
import { findWorkflowOfAgent } from '../src/agent/workflow/registry'
import { taskFromWorkflow } from '../src/agent/work/task'

afterEach(() => {
  setLocale('zh')
})

describe('localized built-in agent names', () => {
  it('follows the UI language while keeping Chinese source names available as aliases', () => {
    setLocale('en')
    expect(defaultAgentNameOf('tutor')).toBe('TutorTurtle')
    expect(defaultAgentNameOf('dispatcher')).toBe('AssistantTurtle')
    expect(defaultAgentNameOf('examiner')).toBe('QuizTurtle')
    expect(defaultAgentNameOf('designer')).toBe('DesignTurtle')
    setLocale('zh')
    expect(defaultAgentNameOf('tutor')).toBe('导师龟')
  })
})

describe('built-in strategy localization', () => {
  it('keeps prompts and display metadata in English while the zh dictionary translates them', () => {
    const strategies = normalizeAgentSettings({}).profiles?.tutor?.strategies!
    const persona = strategies.role[0]
    const docFormat = strategies.work[0]
    const standard = persona.options.find((o) => o.id === 'standard')!
    const markdown = docFormat.options.find((o) => o.id === 'markdown')!

    expect(persona.label).toBe('Tutor persona')
    expect(persona.description).toBe("The tutor's personality, tone, and teaching style in conversation")
    expect(standard.instruction).toContain('[Tutor persona · Standard | Patient explainer]')
    expect(markdown.instruction).toContain('[Document format · Plain Markdown]')

    setLocale('en')
    expect(t(persona.label)).toBe('Tutor persona')
    expect(t(persona.description!)).toBe("The tutor's personality, tone, and teaching style in conversation")
    expect(t(standard.label)).toBe('Standard Tutor')
    expect(t(standard.short!)).toBe('Standard')
    expect(t(standard.description!)).toBe('A patient explainer')
    expect(t(docFormat.label)).toBe('Document format')
    expect(t(docFormat.description!)).toBe('How teaching documents are laid out in work delegated by the tutor')
    expect(t(markdown.label)).toBe('Markdown only')
    expect(t(markdown.description!)).toBe('Markdown syntax only (including LaTeX / plot), maximum compatibility')

    setLocale('zh')
    expect(t(persona.label)).toBe('导师人格')
    expect(t(standard.label)).toBe('标准导师')
    expect(t(docFormat.label)).toBe('文档格式')
  })
})

describe('built-in workflow localization', () => {
  it('keeps agent-facing workflow definitions English while display copy follows the UI language', () => {
    const settings = normalizeAgentSettings({})
    const raw = ['tutor', 'dispatcher', 'examiner', 'designer'].flatMap((id) => workflowsOfAgent(settings, id))
    expect(raw.length).toBe(13)
    const cjk = /[\u3400-\u9fff]/

    for (const wf of raw) {
      expect(wf.name).not.toMatch(cjk)
      expect(wf.description).not.toMatch(cjk)
      expect(wf.todoList.join('\n')).not.toMatch(cjk)
      for (const param of wf.params) expect(param.description).not.toMatch(cjk)

      setLocale('en')
      const en = localizeWorkflowForDisplay(wf)
      expect(en.name).toBe(wf.name)
      expect(en.description).toBe(wf.description)
      expect(en.params.map((p) => p.description)).toEqual(wf.params.map((p) => p.description))
      expect(en.todoList).toEqual(wf.todoList)

      setLocale('zh')
      const zh = localizeWorkflowForDisplay(wf)
      expect(zh.name).toMatch(cjk)
      expect(zh.description).toMatch(cjk)
      expect(zh.todoList).toEqual(wf.todoList)
      for (let i = 0; i < wf.params.length; i++) {
        expect(zh.params[i].description).toMatch(cjk)
      }
    }
  })

  it('custom workflows pass through unchanged', () => {
    const custom = {
      id: 'custom-flow',
      name: 'My custom flow',
      description: 'Custom description',
      params: [{ name: 'x', description: 'Custom param' }],
      todoList: ['Step one'],
    }
    setLocale('zh')
    expect(localizeWorkflowForDisplay(custom)).toEqual(custom)
    setLocale('en')
    expect(localizeWorkflowForDisplay(custom)).toEqual(custom)
  })
})

describe('learning-path profile language default', () => {
  it('resolves language from the user profile context instead of a hardcoded Chinese default', () => {
    const settings = normalizeAgentSettings({})
    const def = findWorkflowOfAgent(settings, 'tutor', 'learning-path')!
    const language = def.params.find((p) => p.name === 'language')
    expect(language).toMatchObject({ defaultFrom: 'profile.language' })
    expect(language).not.toHaveProperty('default')

    const built = taskFromWorkflow(def, { topic: 'English grammar' }, 'task-1', 1, { profileLanguage: '日本語' })
    expect(built.ok).toBe(true)
    if (!built.ok) throw new Error(built.error)
    expect(built.task.params?.language).toBe('日本語')
  })
})