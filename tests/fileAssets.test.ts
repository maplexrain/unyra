/**
 * New images must land in the goal's single `files/` area. `static/` is migration-only read
 * compatibility; no new write path may recreate it.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { saveGoalImage } from '../src/learn/fileAssets'
import { setUserScope } from '../src/lib/storage'
import type { LearnStore } from '../src/learn/types'

function goalStore(): LearnStore {
  return {
    goals: [{ id: 'g1', title: '测试目标', rootNodeId: 'n1', createdAt: 1, updatedAt: 1 }],
    nodes: [],
    edges: [],
    conversations: [],
    activeGoalId: 'g1',
  } as unknown as LearnStore
}

afterEach(() => {
  setUserScope(null)
})

describe('saveGoalImage', () => {
  it('写入 goals/<id>/files，返回 @files 地址，不创建 static', async () => {
    const written: Array<{ rel: string; dataUrl: string }> = []
    const manifests: Array<{ rel: string; body: string }> = []
    ;(globalThis as unknown as { window: unknown }).window = {
      mojiNative: {
        storage: {
          read: async (absPath: string) => {
            const hit = manifests.find((m) => absPath.endsWith(m.rel) || m.rel.endsWith(absPath))
            return hit ? { ok: true, content: hit.body } : { ok: false, error: 'not found' }
          },
          write: async (rel: string, body: string) => {
            const prev = manifests.findIndex((m) => m.rel === rel)
            if (prev >= 0) manifests.splice(prev, 1)
            manifests.push({ rel, body })
            return { ok: true }
          },
          writeBinary: async (rel: string, dataUrl: string) => {
            written.push({ rel, dataUrl })
            return { ok: true }
          },
          info: async () => ({ root: '', defaultRoot: '', isDefault: true }),
        },
      },
    }
    setUserScope('u1')

    const first = await saveGoalImage(goalStore(), 'g1', {
      bytes: new Uint8Array([1, 2, 3]),
      mime: 'image/png',
      name: '受力示意图.png',
      dataUrl: 'data:image/png;base64,AQID',
      width: 640,
      height: 480,
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.url).toBe('@files/受力示意图.png')
    expect(first.image.rel).toBe('goals/g1/files/受力示意图.png')
    expect(written).toHaveLength(1)
    expect(written[0]!.rel).toContain('goals/g1/files/受力示意图.png')
    expect(written.some((w) => w.rel.includes('/static/'))).toBe(false)
    expect(manifests[0]!.rel).toContain('goals/g1/files/manifest.json')

    const again = await saveGoalImage(goalStore(), 'g1', {
      bytes: new Uint8Array([1, 2, 3]),
      mime: 'image/png',
      name: '另一张名字.png',
      dataUrl: 'data:image/png;base64,AQID',
    })
    expect(again.ok).toBe(true)
    if (!again.ok) return
    expect(again.reused).toBe(true)
    expect(again.url).toBe('@files/受力示意图.png')
    expect(written).toHaveLength(1)
  })
})