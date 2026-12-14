/**
 * 课堂文件同步 + 自动改名：回执必须给出改名后的权威 url，改名失败不许假装成功。
 *
 * 真实故障：agent 写完 .lesson.xml，画布按课程标题把文件改了名，节点 data.url 却停在旧名字，
 * 用户点开这张卡就是「路径有问题，找不到了」。这里钉住两件事：
 * 1. 正常改名时，同步结果带回新 url，节点 url/title 一起更新；
 * 2. 改名失败时，renamed=false 且带人话 warnings，节点 url 保持旧值（不指向不存在的路径）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<lesson version="1" id="course_1" title="函数与初等运算：先判范围再变形">
  <scene id="s1" title="开场">
    <board><![CDATA[<div>先判范围</div>]]></board>
  </scene>
</lesson>`

const existing = new Set<string>()
const moves: Array<{ from: string; to: string }> = []
let moveFails = false

vi.mock('../../src/lib/native', () => ({
  native: () => ({
    files: {
      stat: async (path: string) => ({ ok: true as const, exists: existing.has(path) }),
      move: async (from: string, to: string) => {
        if (moveFails) return { ok: false as const, error: '文件被占用' }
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
  return { ...actual, readLocalFile: async () => ({ ok: true as const, content: xml }) }
})

import { syncLessonFileNode } from '../../src/learn/v4/lessonFileSync'
import { emptyLearnStore } from '../../src/learn/store/empty'
import type { LearnStore } from '../../src/learn/types'
import type { NodeRecord } from '../../src/learn/v4/types'

function storeWithLesson(): LearnStore {
  const store = emptyLearnStore()
  store.goals = [{ id: 'g1', title: '高数', question: '', rootNodeId: null, createdAt: 1, updatedAt: 1 }]
  const node = {
    id: 'f1',
    goalId: 'g1',
    kind: 'file',
    title: '新课堂',
    createdAt: 1,
    updatedAt: 1,
    data: {
      fileKind: 'local',
      // 占位名 + 绝对路径：不碰 @files 清单，专测改名与 url 回传
      url: 'C:/tmp/新课堂.lesson.xml',
      viewer: 'classroom',
      viewerMeta: { scenes: 0 },
      contentEmpty: true,
      pathBound: true,
    },
  } as unknown as NodeRecord<'file'>
  store.nodes[node.id] = node as never
  return store
}

beforeEach(() => {
  existing.clear()
  moves.length = 0
  moveFails = false
  existing.add('C:/tmp/新课堂.lesson.xml')
})

describe('syncLessonFileNode 的改名与 url 回传', () => {
  it('按课程标题改名后，带回新 url 并同步节点标题 / 路径 / 幕数', async () => {
    const r = await syncLessonFileNode(storeWithLesson(), 'f1')
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
    if (!r.ok) return

    expect(r.renamed).toBe(true)
    expect(r.url).toBe('C:/tmp/函数与初等运算：先判范围再变形.lesson.xml')
    expect(r.warnings).toBeUndefined()
    expect(moves).toEqual([
      { from: 'C:/tmp/新课堂.lesson.xml', to: 'C:/tmp/函数与初等运算：先判范围再变形.lesson.xml' },
    ])

    const node = r.store.nodes.f1 as unknown as NodeRecord<'file'>
    expect(node.title).toBe('函数与初等运算：先判范围再变形')
    expect(node.data.url).toBe('C:/tmp/函数与初等运算：先判范围再变形.lesson.xml')
    expect(node.data.viewerMeta?.scenes).toBe(1)
    expect(node.data.contentEmpty).toBe(false)
  })

  it('改名失败时不假装成功：renamed=false、给出人话 warning、url 停在旧路径', async () => {
    moveFails = true
    const r = await syncLessonFileNode(storeWithLesson(), 'f1')
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
    if (!r.ok) return

    expect(r.renamed).toBe(false)
    expect(r.warnings?.[0]).toContain('改名没成功')
    expect(moves).toHaveLength(0)

    const node = r.store.nodes.f1 as unknown as NodeRecord<'file'>
    // 文件没动，节点就不能动：停在旧路径才是对的
    expect(node.data.url).toBe('C:/tmp/新课堂.lesson.xml')
    expect(node.title).toBe('新课堂')
    // 幕数属于内容摘要，与改名无关，照旧同步
    expect(node.data.viewerMeta?.scenes).toBe(1)
  })
})