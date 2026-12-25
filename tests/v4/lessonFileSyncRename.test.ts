/**
 * Classroom file sync + auto-rename: the receipt must carry the renamed authoritative url;
 * a failed rename must not pretend to have succeeded.
 *
 * Real incident: after the agent writes a .lesson.xml, the canvas renames the file by course
 * title, but the node's data.url stays on the old name, so opening the card shows "path is
 * wrong, not found". Two things are pinned here:
 * 1. On a normal rename, the sync result brings back the new url and the node url/title update
 *    together;
 * 2. On a failed rename, renamed=false with human-readable warnings, and the node url keeps
 *    the old value (not pointing at a non-existent path).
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
    title: 'New classroom',
    createdAt: 1,
    updatedAt: 1,
    data: {
      fileKind: 'local',
      // Placeholder name + absolute path: don't touch the @files listing; this case targets rename and url callback only
      url: 'C:/tmp/New classroom.lesson.xml',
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
  existing.add('C:/tmp/New classroom.lesson.xml')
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
      { from: 'C:/tmp/New classroom.lesson.xml', to: 'C:/tmp/函数与初等运算：先判范围再变形.lesson.xml' },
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
    expect(r.warnings?.[0]).toContain('renaming failed')
    expect(moves).toHaveLength(0)

    const node = r.store.nodes.f1 as unknown as NodeRecord<'file'>
    // If the file didn't move, the node must not move either: staying on the old path is correct
    expect(node.data.url).toBe('C:/tmp/New classroom.lesson.xml')
    expect(node.title).toBe('New classroom')
    // Scene count is a content summary, independent of renaming; it syncs as before
    expect(node.data.viewerMeta?.scenes).toBe(1)
  })
})