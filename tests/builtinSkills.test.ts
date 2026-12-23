/**
 * Built-in skills under @unyra: workflow skills drive WORKFLOWS_GUIDE and the built-in
 * workflow trigger rows; content-generation references drive fileSpec; process-feedback is
 * available as a built-in skill without scanning the user disk.
 */
import { describe, expect, it } from 'vitest'
import { builtinRead } from '../src/agent/builtinVfs'
import { builtinAgentWorkflowsForVoice, builtinSkillsForAgent, builtinWorkflowSkills } from '../src/agent/builtinSkills'
import { skillFrontmatterSection, skillIndexSection } from '../src/agent/skillStore'
import { WORKFLOWS_GUIDE, compactWorkflowSection, workflowGuideFor, workflowSectionFor } from '../src/learn/ai/workflowsGuide'
import { getFileContentSpec } from '../src/learn/fileContent/specs'
import { builtinWorkflowRows } from '../src/learn/workflows'

describe('内置 skill：工作流 / 内容生成 / 流程反馈', () => {
  it('workflow skill 都以 SKILL.md 存在；frontmatter 仅极简元数据，正文含规程', () => {
    const skills = builtinWorkflowSkills()
    const ids = skills.map((s) => s.workflowId)
    expect(ids).toEqual(
      expect.arrayContaining([
        'teach-node',
        'outline',
        'exam',
        'exam-grade',
        'superlab',
        'explain',
        'plot-fix',
        'compact',
        'classroom',
        'browser-use',
        'images-to-pdf',
        'file-content',
      ]),
    )
    for (const skill of skills) {
      const md = builtinRead(`${skill.absDir}/SKILL.md`)
      expect(md.ok).toBe(true)
      expect(skill.body.length).toBeGreaterThan(0)
      // Frontmatter is injected into prompts: it must stay tiny (name / description / aliases only)
      expect(skill.frontmatter).not.toContain('agentWorkflow')
      expect(skill.frontmatter).not.toContain('trigger:')
      expect(skill.frontmatter).not.toContain('agents:')
      expect(skill.frontmatter.length).toBeLessThan(500)
    }
    const rows = builtinWorkflowRows()
    expect(rows).toHaveLength(12)
    expect(rows[0]).toMatchObject({ id: 'teach-node', name: 'Start lecture', prep: 'ask' })
    expect(rows.find((r) => r.id === 'file-content')?.instruction).toContain('Use skill `workflow-file-content`')
  })

  it('WORKFLOWS_GUIDE / workflowSectionFor 从内置 workflow skill 组装，不再有硬编码副本', () => {
    const teach = workflowSectionFor('teach-node')
    expect(teach.startsWith('### Teach (teach-node)')).toBe(true)
    expect(teach).toContain('Gather the full picture first')
    expect(WORKFLOWS_GUIDE).toContain(teach.replace(/^### /, '### 1. '))
    expect(compactWorkflowSection().startsWith('### [Compact] Long-session handoff summary (compact)')).toBe(true)
    expect(WORKFLOWS_GUIDE).not.toContain('{{workflow:')
    expect(workflowGuideFor(new Set(['teach-node']))).toContain(teach.replace(/^### /, '### 1. '))
    expect(workflowGuideFor(new Set(['teach-node']))).not.toContain('### Generate structure (outline)')
  })

  it('内容生成说明由 content-generation skill references 提供，并动态展开 workflow 占位', () => {
    for (const id of ['superdoc', 'classroom', 'exam']) {
      const ref = builtinRead(`@unyra/agents/designer/skills/content-generation/references/${id}.md`)
      expect(ref.ok).toBe(true)
      if (ref.ok) expect(ref.content).toContain('## Schema')
    }
    const superdoc = getFileContentSpec('superdoc')
    expect(superdoc?.guide).toContain(workflowSectionFor('superlab'))
    expect(superdoc?.guide).not.toContain('{{workflow:')
    expect(getFileContentSpec('classroom')?.guide).toContain(workflowSectionFor('classroom'))
    expect(getFileContentSpec('exam')?.validator).toContain('question count > 0')
  })

  it('role 内置工作流定义由 workflow skill 的 agentWorkflow 提供，保持原有顺序', () => {
    expect(builtinAgentWorkflowsForVoice('tutor').map((w) => w.id)).toEqual([
      'learning-path', 'teach-doc', 'import-materials', 'images-to-pdf', 'research', 'fix-render',
    ])
    expect(builtinAgentWorkflowsForVoice('dispatcher').map((w) => w.id)).toEqual(['dispatch'])
    expect(builtinAgentWorkflowsForVoice('examiner').map((w) => w.id)).toEqual(['exam-paper', 'exam-grade', 'file-content'])
    expect(builtinAgentWorkflowsForVoice('designer').map((w) => w.id)).toEqual(['classroom', 'superdoc', 'file-content'])
  })

  it('内置 skill 按 agent 过滤并进入 role 索引 / work frontmatter，正文不进入提示词', () => {
    const tutor = builtinSkillsForAgent('tutor').map((s) => s.dirName)
    expect(tutor).toEqual(expect.arrayContaining(['workflow-teach-node', 'process-feedback', 'workflow-compact']))
    expect(tutor).not.toContain('workflow-exam')
    expect(tutor).not.toContain('workflow-classroom')

    const designer = builtinSkillsForAgent('designer').map((s) => s.dirName)
    expect(designer).toEqual(expect.arrayContaining(['content-generation', 'workflow-classroom', 'workflow-superlab']))
    expect(designer).not.toContain('workflow-teach-node')

    const external = builtinSkillsForAgent('ext-custom').map((s) => s.dirName)
    expect(external).toEqual(expect.arrayContaining(['process-feedback', 'workflow-compact']))
    expect(external).not.toContain('workflow-teach-node')

    const index = skillIndexSection('tutor')
    expect(index).toContain('`process-feedback`')
    expect(index).toContain('`workflow-teach-node`')
    expect(index).toContain('Process Feedback')
    expect(index).not.toContain('Gather the full picture first')

    const front = skillFrontmatterSection('tutor')
    expect(front).toContain('<skill dir="@unyra/agents/tutor/skills/workflow-teach-node" builtin="true">')
    expect(front).toContain('<skill dir="@unyra/skills/process-feedback" builtin="true">')
    expect(front).not.toContain('Gather the full picture first')
    expect(front).not.toContain('## Dispatch contract')
    expect(front).toContain('@unyra/agents/tutor/skills')
  })
})