import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '../src/i18n'
import { defaultAgentNameOf } from '../src/agent/agentProfile'
import { normalizeAgentSettings } from '../src/agent/settings'
import { findWorkflowOfAgent } from '../src/agent/workflow/registry'
import { taskFromWorkflow } from '../src/agent/work/task'

afterEach(() => {
  setLocale('zh')
})

describe('localized built-in agent names', () => {
  it('follows the UI language while keeping Chinese source names available as aliases', () => {
    setLocale('en')
    expect(defaultAgentNameOf('tutor')).toBe('Tutor Turtle')
    expect(defaultAgentNameOf('dispatcher')).toBe('Assistant Turtle')
    expect(defaultAgentNameOf('examiner')).toBe('Quiz Turtle')
    expect(defaultAgentNameOf('designer')).toBe('Design Turtle')
    expect(defaultAgentNameOf('nvwa')).toBe('Nuwa Turtle')
    setLocale('zh')
    expect(defaultAgentNameOf('tutor')).toBe('导师龟')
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