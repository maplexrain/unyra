/**
 * Localized placeholder titles must still trigger the post-generation auto-rename.
 * Real incident: the Chinese UI creates 「未命名试卷」/「未命名开卷考试」/「新超级文档.html」,
 * but the synchronizers only matched the English placeholder copy, so after the agent wrote
 * the XML/HTML title the node and real file kept their placeholder names.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fileContent = { value: '' }
const existing = new Set<string>()
const moves: Array<{ from: string; to: string }> = []

vi.mock('../../src/lib/native', () => ({
  native: () => ({
    files: {
      stat: async (path: string) => ({ ok: true as const, exists: existing.has(path) }),
      move: async (from: string, to: string) => {
        moves.push({ from, to })
        existing.delete(from)
        existing.add(to)
        return { ok: true as const }
      },
    },
  }),
}))

vi.mock('../../src/lib/localFiles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/localFiles')>()
  return { ...actual, readLocalFile: async () => ({ ok: true as const, content: fileContent.value }) }
})

import { syncExamFileNode } from '../../src/learn/v4/examFileSync'
import { syncSuperdocFileNode } from '../../src/learn/v4/superdocFileSync'
import { syncLessonFileNode } from '../../src/learn/v4/lessonFileSync'
import { buildAttemptDoc } from '../../src/learn/exam/attemptDoc'
import { emptyLearnStore } from '../../src/learn/store/empty'
import type { LearnStore } from '../../src/learn/types'
import type { NodeRecord } from '../../src/learn/v4/types'

function storeWithFile(
  title: string,
  url: string,
  data: Record<string, unknown>,
  id = 'f1',
): LearnStore {
  const store = emptyLearnStore()
  store.goals = [{ id: 'g1', title: '英语语法', question: '', rootNodeId: null, createdAt: 1, updatedAt: 1 }]
  store.nodes[id] = {
    id,
    goalId: 'g1',
    kind: 'file',
    title,
    createdAt: 1,
    updatedAt: 1,
    data: { fileKind: 'local', url, pathBound: true, ...data },
  } as unknown as NodeRecord<'file'>
  return store
}

const EXAM_TITLE = '词性 · 八大词类过关小测'
const SUPERDOC_TITLE = '词性岗位实验台 · 给每个词发一张岗位证'
const CLASSROOM_TITLE = '词性岗位实验'

const EXAM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<exam version="1" kind="quiz" level="medium" minutes="0" title="${EXAM_TITLE}">
  <question id="q1" type="single" points="5">
    <stem><![CDATA[water 在句中是什么词性？]]></stem>
    <option id="A"><![CDATA[名词]]></option>
    <option id="B"><![CDATA[动词]]></option>
    <answer>B</answer>
    <rubric><![CDATA[Full score only when every selection is correct.]]></rubric>
  </question>
</exam>`

const SUPERDOC_HTML = `<!doctype html><html><head><title>${SUPERDOC_TITLE}</title><meta name="unyra-viewer" content="superdoc"></head><body><h1>正文</h1></body></html>`

const LESSON_XML = `<?xml version="1.0" encoding="UTF-8"?>
<lesson version="1" id="course_1" title="${CLASSROOM_TITLE}">
  <scene id="s1" title="开场"><board><![CDATA[<div>正文</div>]]></board></scene>
</lesson>`

beforeEach(() => {
  fileContent.value = ''
  existing.clear()
  moves.length = 0
})

describe('本地化占位标题的文件同步自动改名', () => {
  it('「未命名试卷」写入了 XML 标题后，节点与真实文件一起改名，作答记录同步跟随', async () => {
    const examUrl = 'C:/tmp/未命名试卷.exam.xml'
    const attemptUrl = 'C:/tmp/未命名试卷-第1次作答.html'
    const store = storeWithFile('未命名试卷', examUrl, {
      viewer: 'exam',
      viewerMeta: { questions: 0, attempts: 0, examKind: 'quiz', level: 'medium', minutes: 0 },
      contentEmpty: true,
    })
    const doc = buildAttemptDoc(
      {
        id: 'f1',
        nodeId: '',
        goalId: 'g1',
        title: '未命名试卷',
        kind: 'quiz',
        level: 'medium',
        minutes: 0,
        createdAt: 1,
        attempts: [],
        questions: [],
      },
      {
        id: 'a1',
        startedAt: 2000,
        endedAt: 3000,
        status: 'submitted',
        answers: [],
        inputs: [],
        dwell: {},
        blurs: [],
        forceSubmit: false,
      },
    )
    store.nodes['att-a1'] = {
      id: 'att-a1',
      goalId: 'g1',
      kind: 'file',
      title: '未命名试卷 · 第1次作答',
      createdAt: 2,
      updatedAt: 2,
      data: {
        fileKind: 'local',
        url: attemptUrl,
        pathBound: true,
        attemptOf: 'f1',
        attemptId: 'a1',
        attemptDoc: doc,
      },
    } as unknown as NodeRecord<'file'>
    existing.add(examUrl)
    existing.add(attemptUrl)
    fileContent.value = EXAM_XML

    const r = await syncExamFileNode(store, 'f1')
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
    if (!r.ok) return
    expect(r.renamed).toBe(true)
    expect(r.url).toBe(`C:/tmp/${EXAM_TITLE}.exam.xml`)
    expect(moves).toEqual(
      expect.arrayContaining([
        { from: examUrl, to: `C:/tmp/${EXAM_TITLE}.exam.xml` },
        {
          from: attemptUrl,
          to: `C:/tmp/${EXAM_TITLE}-第1次作答.html`,
        },
      ]),
    )
    const examNode = r.store.nodes.f1 as unknown as NodeRecord<'file'>
    expect(examNode.title).toBe(EXAM_TITLE)
    expect(examNode.data.url).toBe(`C:/tmp/${EXAM_TITLE}.exam.xml`)
    const attemptNode = r.store.nodes['att-a1'] as unknown as NodeRecord<'file'>
    expect(attemptNode.title).toBe(`${EXAM_TITLE} · 第1次作答`)
    expect(attemptNode.data.url).toBe(`C:/tmp/${EXAM_TITLE}-第1次作答.html`)
    expect((attemptNode.data as { attemptDoc?: { title?: string } }).attemptDoc?.title).toBe(EXAM_TITLE)
  })

  it('「新超级文档.html」写入了 HTML <title> 后，节点标题去掉扩展名并移动真实文件', async () => {
    const url = 'C:/tmp/新超级文档.html'
    const store = storeWithFile('新超级文档.html', url, {
      viewer: 'superdoc',
      viewerMeta: { chars: 0 },
      contentEmpty: true,
    })
    existing.add(url)
    fileContent.value = SUPERDOC_HTML

    const r = await syncSuperdocFileNode(store, 'f1')
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
    if (!r.ok) return
    expect(r.renamed).toBe(true)
    expect(r.url).toBe(`C:/tmp/${SUPERDOC_TITLE}.html`)
    expect(moves).toEqual([{ from: url, to: `C:/tmp/${SUPERDOC_TITLE}.html` }])
    const node = r.store.nodes.f1 as unknown as NodeRecord<'file'>
    expect(node.title).toBe(SUPERDOC_TITLE)
    expect(node.data.url).toBe(`C:/tmp/${SUPERDOC_TITLE}.html`)
    expect(node.data.viewerMeta?.chars).toBeGreaterThan(0)
  })

  it('「新课堂」写入了课程标题后，节点与 .lesson.xml 一起改名', async () => {
    const url = 'C:/tmp/新课堂.lesson.xml'
    const store = storeWithFile('新课堂.lesson.xml', url, {
      viewer: 'classroom',
      viewerMeta: { scenes: 0 },
      contentEmpty: true,
    })
    existing.add(url)
    fileContent.value = LESSON_XML

    const r = await syncLessonFileNode(store, 'f1')
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
    if (!r.ok) return
    expect(r.renamed).toBe(true)
    expect(r.url).toBe(`C:/tmp/${CLASSROOM_TITLE}.lesson.xml`)
    expect(moves).toEqual([{ from: url, to: `C:/tmp/${CLASSROOM_TITLE}.lesson.xml` }])
    const node = r.store.nodes.f1 as unknown as NodeRecord<'file'>
    expect(node.title).toBe(CLASSROOM_TITLE)
    expect(node.data.url).toBe(`C:/tmp/${CLASSROOM_TITLE}.lesson.xml`)
  })
})
