/**
 * File content generation spec library: UI catalogue + reference-driven built-in skills.
 * The old fileSpec / workflow APIs are retired: validation is returned on files.write / files.edit.
 */
import { describe, expect, it } from 'vitest'
import {
  fileContentSpecIdOfNode,
  fileContentTaskText,
  getFileContentSpec,
  isFileContentEmpty,
  listFileContentSpecs,
} from '../src/learn/fileContent/specs'
import { agentRuntimeApiAllow, agentRuntimeApiMethods, workRuntimeApiAllow } from '../src/agent/agentProfile'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { builtinSkillsForAgent } from '../src/agent/builtinSkills'
import { validateFileContent } from '../src/learn/fileContent/validators'
import type { NodeRecord } from '../src/learn/v4/types'

function node(overrides: Record<string, unknown> = {}): NodeRecord<'file'> {
  return {
    id: 'f1',
    goalId: 'g1',
    kind: 'file',
    title: '文件',
    createdAt: 1,
    updatedAt: 1,
    data: { fileKind: 'local', url: '@files/a.md', ...overrides },
  } as unknown as NodeRecord<'file'>
}

describe('fileContentSpecs', () => {
  it('清单只给摘要，详情里才有 schema / guide / example / validator', () => {
    const list = listFileContentSpecs()
    expect(list.map((s) => s.id)).toEqual(['superdoc', 'classroom', 'exam', 'openbook'])
    expect(list.find((s) => s.id === 'exam')).not.toHaveProperty('schema')
    const exam = getFileContentSpec('exam')
    expect(exam?.schema).toContain('<question')
    expect(exam?.schema).toContain('<answer>')
    expect(exam?.guide).toContain('attempt record')
    expect(exam?.validator).toContain('question count > 0')
    expect(exam?.example).toContain('<exam')
    const openbook = getFileContentSpec('openbook')
    expect(openbook?.extensions).toEqual(['.open.exam.xml'])
    expect(openbook?.schema).toContain('kind="openbook"')
    expect(openbook?.guide).toContain('Do not force questions')
  })

  it('说明库只登记超级文档 / 课堂 / 试卷；普通文本与普通 html 不再有说明', () => {
    for (const gone of ['markdown', 'txt', 'tex', 'word', 'html']) {
      expect(getFileContentSpec(gone)).toBeNull()
    }
    expect(getFileContentSpec('superdoc')?.extensions).toEqual(['.sdoc.html'])
  })

  it('试卷 / 课堂按扩展名识别，超级文档只认 .sdoc.html，普通 .html 不登记', () => {
    expect(fileContentSpecIdOfNode(node({ url: '@files/小测.exam.xml' }))).toBe('exam')
    expect(fileContentSpecIdOfNode(node({ url: '@files/课件.lesson.xml' }))).toBe('classroom')
    expect(fileContentSpecIdOfNode(node({ url: '@files/实验.sdoc.html' }))).toBe('superdoc')
    expect(fileContentSpecIdOfNode(node({ url: '@files/笔记.md' }))).toBeNull()
    expect(fileContentSpecIdOfNode(node({ url: '@files/说明.txt' }))).toBeNull()
    expect(fileContentSpecIdOfNode(node({ url: '@files/网页.html' }))).toBeNull()
    // viewer stays authoritative: old .html superdocs are recognized by viewer / marks and must not break on a suffix change
    expect(fileContentSpecIdOfNode(node({ viewer: 'superdoc', url: '@files/老实验.html' }))).toBe('superdoc')
  })

  it('空卷（有骨架、没题）算空；有题就不算', () => {
    const empty = node({ viewer: 'exam', url: '@files/a.exam.xml', exam: { questions: [], attempts: [] } })
    expect(isFileContentEmpty(empty)).toBe(true)
    const filled = node({
      viewer: 'exam',
      url: '@files/a.exam.xml',
      exam: { questions: [{ id: 'q1' }], attempts: [] },
    })
    expect(isFileContentEmpty(filled)).toBe(false)
  })

  it('超级文档 / 课堂 / 普通文件空壳各自有判定', () => {
    expect(isFileContentEmpty(node({ viewer: 'superdoc', url: '@files/a.html', viewerMeta: { chars: 0 } }))).toBe(true)
    expect(isFileContentEmpty(node({ viewer: 'superdoc', url: '@files/a.html', viewerMeta: { chars: 12 } }))).toBe(false)
    expect(isFileContentEmpty(node({ viewer: 'classroom', url: '@files/a.lesson.xml', viewerMeta: { scenes: 0 } }))).toBe(true)
    expect(isFileContentEmpty(node({ url: '@files/a.txt', contentEmpty: true }))).toBe(true)
    expect(isFileContentEmpty(node({ url: '@files/a.txt', contentEmpty: false }))).toBe(false)
  })

  it('内容生成指令只带定位参数，处理步骤不重复进群聊', () => {
    expect(fileContentTaskText('exam', 'n1', '@files/小测.exam.xml')).toBe(
      '[Content generation] spec=exam node=n1 url=@files/小测.exam.xml',
    )
    expect(fileContentTaskText('classroom', 'n2', '@files/课.lesson.xml', 'doc-1')).toBe(
      '[Content generation] spec=classroom node=n2 url=@files/课.lesson.xml doc=doc-1',
    )
  })

  it('课堂说明写明来源文档、路径权威、清单完整与零动画合法', () => {
    const classroom = getFileContentSpec('classroom')
    expect(classroom?.guide).toContain('doc=')
    expect(classroom?.guide).toContain('course.title')
    expect(classroom?.guide).toContain('read back')
    expect(classroom?.guide).toContain('must-memorize list')
    expect(classroom?.guide).toContain('Zero data-anim is completely legal')
  })
})

describe('fileSpec / workflow 已从 agent API 退役', () => {
  it('validateFileContent 仍拦下空卷、放过有题目的合法卷', () => {
    const empty = validateFileContent('exam', '<exam version="1" kind="quiz" level="easy"></exam>')
    expect(empty.ok).toBe(false)
    expect(empty.errors.join('\n')).toContain('No questions parsed')

    const valid = validateFileContent(
      'exam',
      `<exam version="1" kind="quiz" level="easy" minutes="10">
  <question id="q1" type="single" points="1">
    <stem><![CDATA[$1+1$ 等于？]]></stem>
    <option id="A"><![CDATA[1]]></option>
    <option id="B"><![CDATA[2]]></option>
    <answer>B</answer>
    <rubric><![CDATA[直接相加]]></rubric>
  </question>
</exam>`,
    )
    expect(valid.ok).toBe(true)
    expect(valid.stats?.questions).toBe(1)
  })

  it('权限面与提示词不再包含 fileSpec / workflow API', () => {
    expect(agentRuntimeApiAllow('tutor')).not.toContain('fileSpec')
    expect(agentRuntimeApiAllow('tutor')).not.toContain('workflow')
    expect(agentRuntimeApiMethods('tutor')).not.toHaveProperty('fileSpec')
    expect(workRuntimeApiAllow('tutor')).not.toContain('fileSpec')
    expect(workRuntimeApiAllow('tutor')).not.toContain('workflow')
    const prompt = buildWorkSystem('tutor')
    expect(prompt).not.toContain('<file_content_rules>')
    expect(prompt).not.toContain('api.fileSpec')
    expect(prompt).not.toContain('api.workflow')
  })

  it('内容生成说明迁入 content-generation skill 正文按需读取，校验走文件写入回执', () => {
    for (const agent of ['designer', 'examiner'] as const) {
      const skill = builtinSkillsForAgent(agent).find((s) => s.dirName === 'content-generation')
      expect(skill?.absDir).toBe(`@unyra/agents/${agent}/skills/content-generation`)
      expect(skill?.body).toContain('validation')
      expect(skill?.body).toContain('references/')
      expect(skill?.body).not.toContain('api.fileSpec')
    }
    // Content-generation is agent-owned, not visible to the tutor
    expect(builtinSkillsForAgent('tutor').some((s) => s.dirName === 'content-generation')).toBe(false)
  })
})
