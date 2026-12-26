/**
 * Process-feedback must answer a prompt-load question, not only audit information and time:
 * whether prompt/skill/tool text can be deleted, merged, compressed, or moved on-demand without
 * losing accuracy. These assertions keep the rubric, ledger, and report section wired together.
 */
import { describe, expect, it } from 'vitest'
import { builtinRead } from '../src/agent/builtinVfs'

describe('process-feedback prompt load review', () => {
  it('skill requires a prompt ledger and the on-demand rubric', () => {
    const skill = builtinRead('@unyra/skills/process-feedback/SKILL.md')
    expect(skill.ok).toBe(true)
    if (!skill.ok) return
    expect(skill.content).toContain('feedback.prompt')
    expect(skill.content).toContain('references/prompt-review.md')
    expect(skill.content).toContain('prompt-load verdict')

    const rubric = builtinRead('@unyra/skills/process-feedback/references/prompt-review.md')
    expect(rubric.ok).toBe(true)
    if (!rubric.ok) return
    expect(rubric.content).toContain('move-on-demand')
    expect(rubric.content).toContain('intentional duplication')
    expect(rubric.content).toContain('insufficient evidence')
  })

  it('template and collection brief expose the prompt-load section to works and the final report', () => {
    const template = builtinRead('@unyra/skills/process-feedback/references/feedback-template.md')
    expect(template.ok).toBe(true)
    if (template.ok) {
      expect(template.content).toContain('### 6.3 Prompt load and redundancy')
      expect(template.content).toContain('Verdict:')
      expect(template.content).toContain('est. tokens')
    }

    const brief = builtinRead('@unyra/skills/process-feedback/references/collection-brief.md')
    expect(brief.ok).toBe(true)
    if (brief.ok) {
      expect(brief.content).toContain('Prompt load:')
      expect(brief.content).toContain('duplicated or unused')
    }
  })
})