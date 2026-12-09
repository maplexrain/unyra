// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { ensureFileNodeCopy } from '../src/learn/fileNodeCopy'
import { refreshStorageRoot, setUserScope } from '../src/lib/storage'
import type { NodeRecord } from '../src/learn/v4/types'
import { goalRecord, makeV4Store } from './v4/storeFixture'

const goalId = 'g1'
const nestedNode: NodeRecord<'file'> = {
  id: 'f1',
  goalId,
  kind: 'file',
  title: '第一章 函数与极限',
  createdAt: 0,
  updatedAt: 0,
  data: {
    fileKind: 'local',
    url: '@files/高等数学/上册/第一章 函数与极限/第一章 函数与极限.pdf',
    pathBound: true,
  },
}

afterEach(() => {
  delete (window as { unyraNative?: unknown }).unyraNative
})

describe('文件节点 @files 嵌套路径', () => {
  it('副本已在子目录里时按真实路径打开，不再拿根目录文件名去误判缺失', async () => {
    let statted = ''
    ;(window as { unyraNative?: unknown }).unyraNative = {
      storage: { info: async () => ({ root: 'C:/root' }) },
      files: {
        stat: async (p: string) => {
          statted = p
          return { ok: true, exists: true }
        },
      },
    }
    setUserScope('u1')
    await refreshStorageRoot()

    const store = makeV4Store([nestedNode], [goalRecord(goalId, '目标')])
    const copy = await ensureFileNodeCopy(store, nestedNode)
    expect('error' in copy).toBe(false)
    if ('error' in copy) return
    expect(copy.absPath).toBe(
      'C:/root/users/u1/goals/g1/files/高等数学/上册/第一章 函数与极限/第一章 函数与极限.pdf',
    )
    expect(statted).toBe(copy.absPath)
  })
})
