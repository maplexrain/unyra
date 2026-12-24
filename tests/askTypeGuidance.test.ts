/**
 * The ask form has six question types; the failure mode this pins is prompt drift:
 * the model keeps emitting single/short because the guidance only enumerates type names
 * and every example is a single-choice. Selection rules must stay in the always-on work
 * prompt and in the compact API note, not only in askForm's error text.
 */
import { describe, expect, it } from 'vitest'
import { WORK_BASE_GUIDE } from '../src/learn/ai/workBase'
import { workApiPromptPartsFor } from '../src/learn/ai/apiPromptSections'

describe('ask 题型选择提示词', () => {
  it('工作层基座提示词写清按答案形态选题型', () => {
    expect(WORK_BASE_GUIDE).toContain('chosen by answer shape rather than habit')
    expect(WORK_BASE_GUIDE).toContain('choices → `single` / `multiple`')
    expect(WORK_BASE_GUIDE).toContain('→ `slider`')
    expect(WORK_BASE_GUIDE).toContain('→ `dual_slider`')
    expect(WORK_BASE_GUIDE).toContain('→ `upload`')
  })

  it('工作层 API 速查里能看到六种题型，而不是只有「弹表单」', () => {
    const parts = workApiPromptPartsFor('tutor')
    const text = parts.fixed + '\n' + parts.variable
    expect(text).toContain('single / multiple / short / slider / dual_slider / upload')
  })
})